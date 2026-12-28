import { Effect, Predicate } from "effect";
import {
  defaultContentSlot,
  isOwnContentSlot,
  variantValue,
  type ComponentId,
  type ComponentProp,
  type Layer,
} from "@draftroom/core";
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
  "data-content-slot",
  "data-content-slot-cleared",
  "data-paper-locked",
  "data-final-line",
  "data-draftroom-shader",
  "data-draftroom-gap",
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
  "data-content-slot",
  "data-content-slot-cleared",
  "data-paper-locked",
  "data-draftroom-shader",
  "data-draftroom-gap",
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

function propAccessExpr(name: string): string {
  return jsxIdentifier.test(name) ? "props." + name : "props[" + literal(name) + "]";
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
  slotBindings?: ReadonlyMap<Element, string>,
): string {
  function serialize(element: Element, depth: number): string {
    const pad = "  ".repeat(depth);
    const usage = linked?.get(element);

    if (usage !== undefined) {
      const localName = collector.register(usage.link);
      const attrParts: string[] = [];
      const baseProps = formatLinkedProps(usage.props);

      if (baseProps.length > 0) attrParts.push(baseProps);

      const childrenSlot = usage.slots.find(
        (slot) => slot.name.toLowerCase() === defaultContentSlot,
      );

      const spreadSlots: string[] = [];

      for (const slot of usage.slots) {
        if (slot === childrenSlot) continue;

        const expr = slot.cleared
          ? "null"
          : slot.children.length === 1 && slot.children[0] !== undefined
            ? serialize(slot.children[0], depth + 1).trimStart()
            : "<>\n" +
              slot.children.map((child) => serialize(child, depth + 2)).join("\n") +
              "\n" +
              pad +
              "  </>";

        if (jsxIdentifier.test(slot.name)) attrParts.push(slot.name + "={" + expr + "}");
        else spreadSlots.push(literal(slot.name) + ": " + expr);
      }

      if (spreadSlots.length > 0) attrParts.push("{...{" + spreadSlots.join(", ") + "}}");

      const openingTag =
        attrParts.length === 0 ? "<" + localName : "<" + localName + " " + attrParts.join(" ");

      if (childrenSlot === undefined) return pad + openingTag + " />";

      if (childrenSlot.cleared) return pad + openingTag + ">{null}</" + localName + ">";

      const childBody = childrenSlot.children.map((child) => serialize(child, depth + 1));

      return [pad + openingTag + ">", ...childBody, pad + "</" + localName + ">"].join("\n");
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

    const slotName = slotBindings?.get(element);

    if (children.length === 0) {
      if (slotName !== undefined) {
        const slotExpr = "{" + propAccessExpr(slotName) + "}";

        if (liveShaderLine !== undefined)
          return [opening + ">", liveShaderLine, pad + "  " + slotExpr, pad + closing].join("\n");

        return opening + ">" + slotExpr + closing;
      }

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

    if (slotName !== undefined) {
      // An emptied slot is null, and only a slot that nobody filled shows the default.
      const slotBody = [
        pad + "  {" + propAccessExpr(slotName) + " === undefined ? (",
        pad + "    <>",
        ...children.map((child) => serialize(child, depth + 3)),
        pad + "    </>",
        pad + "  ) : (",
        pad + "    " + propAccessExpr(slotName),
        pad + "  )}",
      ];

      if (liveShaderLine !== undefined) slotBody.unshift(liveShaderLine);

      return [opening + ">", ...slotBody, pad + closing].join("\n");
    }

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

type ExportComponentOptions = {
  readonly variants?: readonly { readonly scene: Scene; readonly frame: Layer }[];
  readonly linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>;
  readonly liveShaders?: boolean;
  readonly clean?: boolean;
};

function collectSceneContentSlots(scene: Scene, root: Layer): readonly string[] {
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

  const slotNames: string[] = [];
  const seenSlotNames = new Set<string>();

  for (const entry of [{ scene, frame: node }, ...variantEntries]) {
    for (const slotName of collectSceneContentSlots(entry.scene, entry.frame)) {
      const lower = slotName.toLowerCase();

      if (seenSlotNames.has(lower)) continue;
      seenSlotNames.add(lower);
      slotNames.push(slotName);
    }
  }

  const variants = variantEntries.map((entry) => entry.frame);
  const axes = definitions.filter((prop) => prop.kind === "variant");
  const lines: string[] = [];

  if (definitions.length > 0 || slotNames.length > 0) {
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

    for (const slotName of slotNames) {
      const propKey = jsxIdentifier.test(slotName) ? slotName : literal(slotName);
      lines.push("  " + propKey + "?: ReactNode;");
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
  const collector = new ImportCollector([
    fnName,
    propsTypeName,
    "props",
    "styles",
    "React",
    ...(slotNames.length > 0 ? ["ReactNode"] : []),
  ]);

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
      slotBindings,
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
      slotBindings,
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

  const importLines = [
    ...(slotNames.length > 0 ? ['import type { ReactNode } from "react";'] : []),
    ...collector.lines(),
  ];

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
