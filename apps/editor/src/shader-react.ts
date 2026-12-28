import { Predicate } from "effect";
import {
  legacyShaderDefaultFit,
  shaderDefinition,
  shaderImageSrc,
  type ShaderFill,
  type ShaderParamValue,
} from "@draftroom/core";

/** React component package for live shader exports. */
export const shaderReactPackage = "@paper-design/shaders-react";

/** Live shader binding attached to an exported React element. */
export type LiveShaderBinding = {
  readonly fill: ShaderFill;
  readonly opacity: number;
  /** Corners of the area inside the border of its layer. */
  readonly radius: string;
};

/** Named JSX prop emitted on a live @paper-design/shaders-react component. */
export type ShaderReactProp = {
  readonly name: string;
  readonly value: ShaderParamValue | readonly string[];
};

/** Import descriptor matching ImportCollector's link contract. */
export type ShaderReactLink = {
  readonly importPath: string;
  readonly exportName: string;
  readonly isDefault: boolean;
};

function safeJson(
  value: ShaderParamValue | readonly string[] | Readonly<Record<string, string | number>>,
): string {
  return JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

/** Build the import descriptor for a shader's @paper-design/shaders-react component. */
export function shaderReactLink(fill: ShaderFill): ShaderReactLink {
  const def = shaderDefinition(fill.kind);

  return {
    importPath: shaderReactPackage,
    exportName: def.componentName,
    isDefault: false,
  };
}

/** Derive ordered @paper-design/shaders-react props directly from the shader registry. */
export function shaderReactProps(fill: ShaderFill): readonly ShaderReactProp[] {
  const def = shaderDefinition(fill.kind);
  const props: ShaderReactProp[] = [];

  if (def.colors !== undefined && fill.colors !== undefined) {
    props.push({ name: "colors", value: [...fill.colors] });
  }

  const image = shaderImageSrc(fill.image);

  if (def.image !== "none" && image !== undefined) {
    props.push({ name: "image", value: image });
  }

  for (const param of def.params) {
    const value = fill.params[param.key];

    if (value !== undefined) props.push({ name: param.key, value });
  }

  if (def.animated) {
    props.push({ name: "speed", value: fill.paused ? 0 : fill.speed });

    if (fill.frame !== undefined) props.push({ name: "frame", value: fill.frame });
  }

  const scale = fill.scale ?? 1;
  const rotation = fill.rotation ?? 0;
  const offsetX = fill.offsetX ?? 0;
  const offsetY = fill.offsetY ?? 0;
  const fit = fill.fit ?? legacyShaderDefaultFit(fill.kind);

  if (fill.scale !== undefined || scale !== def.defaultScale)
    props.push({ name: "scale", value: scale });

  if (fill.rotation !== undefined || rotation !== def.defaultRotation)
    props.push({ name: "rotation", value: rotation });

  if (fill.offsetX !== undefined || offsetX !== def.defaultOffsetX)
    props.push({ name: "offsetX", value: offsetX });

  if (fill.offsetY !== undefined || offsetY !== def.defaultOffsetY)
    props.push({ name: "offsetY", value: offsetY });

  if (fill.fit !== undefined || fit !== def.defaultFit) props.push({ name: "fit", value: fit });

  return props;
}

/** Format a self-closing live @paper-design/shaders-react JSX element preserving fill bounds and opacity. */
export function formatShaderReactElement(localName: string, binding: LiveShaderBinding): string {
  const parts: string[] = [];

  for (const prop of shaderReactProps(binding.fill)) {
    const encoded =
      Predicate.isBoolean(prop.value) || Predicate.isNumber(prop.value)
        ? String(prop.value)
        : safeJson(prop.value);

    parts.push(prop.name + "={" + encoded + "}");
  }

  const baseStyle = {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    borderRadius: binding.radius,
    pointerEvents: "none",
  };

  const styleProp =
    binding.opacity < 1 ? { ...baseStyle, opacity: Number(binding.opacity.toFixed(4)) } : baseStyle;

  parts.push("style={" + safeJson(styleProp) + "}");

  const linked = Object.keys(binding.fill.colorTokens ?? {});

  // The component takes plain colors only, so the code says which ones followed a token.
  const note =
    linked.length === 0
      ? ""
      : "{/* These colors follow color tokens in Draftroom, but not here: " +
        linked.join(", ") +
        " */}";

  return note + "<" + localName + " " + parts.join(" ") + " />";
}
