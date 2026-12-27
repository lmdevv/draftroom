import { Effect, Predicate } from "effect";
import { variantValue, type ComponentId, type ComponentProp, type Layer } from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import { tailwindClass } from "./tailwind.ts";
import {
  declarations,
  standalone,
  type LinkedComponentTarget,
  type LinkedInstance,
  type LinkedPropValue,
} from "./export-html.ts";
import {
  formatShaderReactElement,
  shaderReactLink,
  type LiveShaderBinding,
} from "./shader-react.ts";
import type { CSSProperties } from "react";

const attributes = [
  "href",
  "rel",
  "viewBox",
  "width",
  "height",
  "preserveAspectRatio",
  "overflow",
  "d",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "vector-effect",
  "id",
  "layer-name",
  "data-paper-locked",
  "data-final-line",
  "data-draftroom-shader",
];

function literal(value: string | CSSProperties) {
  return JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

type LinkedImport = {
  readonly importPath: string;
  readonly exportName: string;
  readonly isDefault: boolean;
  readonly localName: string;
};

const editorOnlyAttributes = new Set([
  "id",
  "layer-name",
  "data-paper-locked",
  "data-draftroom-shader",
]);

function cleanComponentIdentifier(name: string): string {
  const parts = name
    .replaceAll(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 0) return "Component";

  const pascal = parts.map((part) => (part[0]?.toUpperCase() ?? "") + part.slice(1)).join("");

  if (!/^[A-Za-z_$]/.test(pascal)) return "Component" + pascal;

  return pascal === "React" ? "ReactComponent" : pascal;
}

const jsxIdentifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

class ImportCollector {
  private readonly byKey = new Map<string, LinkedImport>();
  private readonly usedNames: Set<string>;

  /** @param reserved - Names the surrounding module declares, which an import would redeclare. */
  constructor(reserved: Iterable<string> = []) {
    this.usedNames = new Set(reserved);
  }

  register(link: LinkedInstance["link"]): string {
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

  entries(): readonly LinkedImport[] {
    return Array.from(this.byKey.values());
  }

  lines(): readonly string[] {
    return Array.from(this.byKey.values(), ({ importPath, exportName, isDefault, localName }) => {
      if (isDefault) return "import " + localName + " from " + literal(importPath) + ";";

      if (localName === exportName)
        return "import { " + exportName + " } from " + literal(importPath) + ";";

      return "import { " + exportName + " as " + localName + " } from " + literal(importPath) + ";";
    });
  }
}

function formatLinkedProps(entries: readonly LinkedPropValue[]): string {
  const parts: string[] = [];
  const spread: string[] = [];

  for (const { name, value } of entries) {
    const encoded = Predicate.isBoolean(value) ? String(value) : literal(value);

    if (jsxIdentifier.test(name)) parts.push(name + "={" + encoded + "}");
    else spread.push(literal(name) + ": " + encoded);
  }

  if (spread.length > 0) parts.push("{...{" + spread.join(", ") + "}}");

  return parts.join(" ");
}

function serializeTree(
  root: HTMLElement,
  props: ReadonlyMap<HTMLElement, CSSProperties>,
  styles: "inline" | "tailwind",
  bindings: ReadonlyMap<Element, { prop: ComponentProp; hidden: boolean }> | undefined,
  linked: ReadonlyMap<Element, LinkedInstance> | undefined,
  collector: ImportCollector,
  liveShaders?: ReadonlyMap<Element, LiveShaderBinding>,
  clean = false,
): string {
  function serialize(element: Element, depth: number): string {
    const pad = "  ".repeat(depth);
    const usage = linked?.get(element);

    if (usage !== undefined) {
      const localName = collector.register(usage.link);
      const formatted = formatLinkedProps(usage.props);

      return formatted.length === 0
        ? pad + "<" + localName + " />"
        : pad + "<" + localName + " " + formatted + " />";
    }

    const tag = element.localName;
    const pairs = [];

    for (const key of attributes) {
      if (clean && editorOnlyAttributes.has(key)) continue;
      const value = element.getAttribute(key);

      if (value !== null)
        pairs.push(
          key.replace(
            /^(stroke|fill|vector)-([a-z])/,
            (_match, prop: string, letter: string) => prop + letter.toUpperCase(),
          ) +
            "={" +
            literal(value) +
            "}",
        );
    }

    const properties = element instanceof HTMLElement ? (props.get(element) ?? {}) : {};

    if (styles === "tailwind") {
      const { backgroundImage, maskImage, ...rest } = properties;
      const embeddedBg = backgroundImage?.includes('url("data:image/') === true;
      const embeddedMask = maskImage?.includes('url("data:image/') === true;

      if (embeddedBg || embeddedMask) {
        const inlineStyle: CSSProperties = {
          ...(embeddedBg && { backgroundImage }),
          ...(embeddedMask && { maskImage }),
        };

        pairs.push("style={" + literal(inlineStyle) + "}");
      }

      const classProps: CSSProperties = {
        ...rest,
        ...(!embeddedBg && backgroundImage !== undefined && { backgroundImage }),
        ...(!embeddedMask && maskImage !== undefined && { maskImage }),
      };

      const classes = Array.from(declarations(classProps), ([name, value]) =>
        tailwindClass(name, value),
      );

      pairs.push("className={" + literal(classes.join(" ")) + "}");
    } else pairs.push("style={" + literal(properties) + "}");
    const opening = pad + "<" + tag + " " + pairs.join(" ");
    const closing = "</" + tag + ">";
    const children = Array.from(element.children);
    const liveShader = liveShaders?.get(element);

    const liveShaderLine =
      liveShader === undefined
        ? undefined
        : pad +
          "  " +
          formatShaderReactElement(
            collector.register(shaderReactLink(liveShader.fill)),
            liveShader,
          );

    if (children.length === 0) {
      if (liveShaderLine !== undefined)
        return [opening + ">", liveShaderLine, pad + closing].join("\n");

      const content = element.textContent;
      const binding = bindings?.get(element);

      if (binding?.prop.kind === "text")
        return (
          opening +
          ">{props[" +
          literal(binding.prop.name) +
          "] ?? " +
          literal(content) +
          "}" +
          closing
        );

      return content === "" ? opening + " />" : opening + ">{" + literal(content) + "}" + closing;
    }

    const body = children.map((child) => {
      const binding = bindings?.get(child);

      if (binding?.prop.kind !== "boolean") return serialize(child, depth + 1);

      const condition = "props[" + literal(binding.prop.name) + "] ?? " + String(!binding.hidden);

      return [pad + "  {(" + condition + ") && (", serialize(child, depth + 2), pad + "  )}"].join(
        "\n",
      );
    });

    if (liveShaderLine !== undefined) body.unshift(liveShaderLine);

    const binding = bindings?.get(element);

    if (binding?.prop.kind === "text")
      return [
        opening + ">{props[" + literal(binding.prop.name) + "] ?? (<>",
        ...body,
        pad + "</>)}" + closing,
      ].join("\n");

    return [opening + ">", ...body, pad + closing].join("\n");
  }

  return serialize(root, 0);
}

/** Generated JSX markup together with deduplicated imports for linked component instances. */
export type ExportedJsx = {
  readonly jsx: string;
  readonly imports: readonly LinkedImport[];
};

/** Serialize JSX along with deduplicated import statements for any linked component instances. */
export function exportLinkedJsx(
  root: HTMLElement,
  props: ReadonlyMap<HTMLElement, CSSProperties>,
  styles: "inline" | "tailwind" = "inline",
  bindings?: ReadonlyMap<Element, { prop: ComponentProp; hidden: boolean }>,
  linked?: ReadonlyMap<Element, LinkedInstance>,
  liveShaders?: ReadonlyMap<Element, LiveShaderBinding>,
  clean = false,
): ExportedJsx {
  const collector = new ImportCollector();
  const body = serializeTree(root, props, styles, bindings, linked, collector, liveShaders, clean);
  const imports = collector.entries();

  if (imports.length === 0) return { jsx: body, imports };

  return { jsx: collector.lines().join("\n") + "\n\n" + body, imports };
}

/** Keep the original React style values, including numeric units, before CSS serialization. */
export function exportJsx(
  root: HTMLElement,
  props: ReadonlyMap<HTMLElement, CSSProperties>,
  styles: "inline" | "tailwind" = "inline",
  bindings?: ReadonlyMap<Element, { prop: ComponentProp; hidden: boolean }>,
  liveShaders?: ReadonlyMap<Element, LiveShaderBinding>,
): string {
  return exportLinkedJsx(root, props, styles, bindings, undefined, liveShaders).jsx;
}

type ExportComponentOptions = {
  readonly variants?: readonly { readonly scene: Scene; readonly frame: Layer }[];
  readonly linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>;
  readonly liveShaders?: boolean;
  readonly clean?: boolean;
};

/** A reusable module omits editor IDs and includes the font faces used by this branch. */
export const exportComponent = Effect.fn("jsx.component")(function* (
  scene: Scene,
  node: Layer,
  styles: "inline" | "tailwind",
  options: ExportComponentOptions = {},
) {
  const clean = options.clean === true;
  const fnName = clean ? cleanComponentIdentifier(node.name) : "DraftroomLayer";
  const propsTypeName = clean ? fnName + "Props" : "DraftroomProps";
  const definitions = node.componentProps ?? [];

  const variantEntries: readonly { readonly scene: Scene; readonly frame: Layer }[] =
    options.variants ??
    (node.componentId !== undefined
      ? Array.from(scene.byId.values()).flatMap((layer) =>
          layer.variantOf === node.componentId ? [{ scene, frame: layer }] : [],
        )
      : []);

  const variants = variantEntries.map((entry) => entry.frame);
  const axes = definitions.filter((prop) => prop.kind === "variant");
  const lines: string[] = [];

  if (definitions.length > 0) {
    lines.push("export type " + propsTypeName + " = {");

    for (const prop of definitions) {
      const type =
        prop.kind === "variant"
          ? Array.from(
              new Set([node, ...variants].map((frame) => literal(variantValue(frame, prop)))),
            ).join(" | ")
          : { boolean: "boolean", text: "string" }[prop.kind];

      lines.push("  " + literal(prop.name) + "?: " + type + ";");
    }

    lines.push(
      "};",
      "",
      "export default function " + fnName + "(props: " + propsTypeName + " = {}) {",
    );
  } else lines.push("export default function " + fnName + "() {");
  const fonts = new Set<string>();
  const missingFonts = new Set<string>();

  // Classic JSX compiles to React.createElement, so an import must not take that name either.
  const collector = new ImportCollector([fnName, propsTypeName, "props", "styles", "React"]);

  for (const entry of [...variantEntries, { scene, frame: node }]) {
    const { frame, scene: frameScene } = entry;

    const renderOptions =
      options.linkedComponents !== undefined
        ? {
            definitions,
            linkedComponents: options.linkedComponents,
            liveShaders: options.liveShaders === true,
          }
        : { definitions, liveShaders: options.liveShaders === true };

    const {
      selected,
      css,
      props,
      bindings,
      linked,
      liveShaders,
      missingFonts: variantMissing,
    } = yield* standalone(frameScene, frame, "tsx", renderOptions);

    fonts.add(css.textContent);

    for (const family of variantMissing) missingFonts.add(family);

    const body = serializeTree(
      selected,
      props,
      styles,
      bindings,
      linked,
      collector,
      liveShaders,
      clean,
    )
      .split("\n")
      .map((line) => "      " + line);

    const condition = axes
      .map(
        (axis) =>
          "(props[" +
          literal(axis.name) +
          "] ?? " +
          literal(axis.defaultValue) +
          ") === " +
          literal(variantValue(frame, axis)),
      )
      .join(" && ");

    const guard = frame === node ? "" : "if (" + condition + ") ";
    lines.push(
      "  " + guard + "return (",
      "    <>",
      "      <style>{styles}</style>",
      ...body,
      "    </>",
      "  );",
    );
  }

  const importLines = collector.lines();
  const header = importLines.length > 0 ? [...importLines, ""] : [];

  return {
    code: [
      ...header,
      ...lines,
      "}",
      "",
      "const styles = " + literal(Array.from(fonts).join("\n")) + ";",
      "",
    ].join("\n"),
    missingFonts: Array.from(missingFonts),
    componentName: fnName,
  };
});
