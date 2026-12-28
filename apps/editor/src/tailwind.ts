const keywords: ReadonlyMap<string, string> = new Map([
  ["box-sizing:border-box", "box-border"],
  ["position:relative", "relative"],
  ["position:absolute", "absolute"],
  ["display:block", "block"],
  ["display:flex", "flex"],
  ["flex-direction:row", "flex-row"],
  ["flex-direction:column", "flex-col"],
  ["flex:none", "flex-none"],
  ["align-self:auto", "self-auto"],
  ["align-self:start", "self-start"],
  ["align-self:flex-start", "self-start"],
  ["align-self:end", "self-end"],
  ["align-self:flex-end", "self-end"],
  ["align-self:center", "self-center"],
  ["align-self:stretch", "self-stretch"],
  ["align-self:baseline", "self-baseline"],
  ["align-self:last baseline", "self-baseline-last"],
  ["isolation:isolate", "isolate"],
  ["isolation:auto", "isolation-auto"],
  ["align-items:start", "items-start"],
  ["align-items:center", "items-center"],
  ["align-items:end", "items-end"],
  ["align-items:baseline", "items-baseline"],
  ["align-items:first baseline", "items-baseline"],
  ["align-items:last baseline", "items-baseline-last"],
  ["justify-content:start", "justify-start"],
  ["justify-content:center", "justify-center"],
  ["justify-content:end", "justify-end"],
  ["justify-content:space-between", "justify-between"],
  ["overflow:hidden", "overflow-hidden"],
  ["overflow:visible", "overflow-visible"],
  ["overflow:auto", "overflow-auto"],
  ["width:20%", "w-1/5"],
  ["width:25%", "w-1/4"],
  ["width:40%", "w-2/5"],
  ["width:50%", "w-1/2"],
  ["width:60%", "w-3/5"],
  ["width:75%", "w-3/4"],
  ["width:80%", "w-4/5"],
  ["width:100%", "w-full"],
  ["width:auto", "w-auto"],
  ["width:max-content", "w-max"],
  ["height:20%", "h-1/5"],
  ["height:25%", "h-1/4"],
  ["height:40%", "h-2/5"],
  ["height:50%", "h-1/2"],
  ["height:60%", "h-3/5"],
  ["height:75%", "h-3/4"],
  ["height:80%", "h-4/5"],
  ["height:100%", "h-full"],
  ["height:auto", "h-auto"],
  ["height:max-content", "h-max"],
  ["max-height:100%", "max-h-full"],
  ["font-style:italic", "italic"],
  ["font-style:normal", "not-italic"],
  ["text-align:left", "text-left"],
  ["text-align:center", "text-center"],
  ["text-align:right", "text-right"],
  ["text-align:justify", "text-justify"],
  ["text-transform:none", "normal-case"],
  ["text-transform:uppercase", "uppercase"],
  ["text-transform:lowercase", "lowercase"],
  ["text-transform:capitalize", "capitalize"],
  ["text-decoration:none", "no-underline"],
  ["text-decoration:underline", "underline"],
  ["text-decoration:line-through", "line-through"],
  ["text-decoration-style:solid", "decoration-solid"],
  ["text-decoration-style:double", "decoration-double"],
  ["text-decoration-style:dotted", "decoration-dotted"],
  ["text-decoration-style:dashed", "decoration-dashed"],
  ["text-decoration-style:wavy", "decoration-wavy"],
  ["white-space:pre-wrap", "whitespace-pre-wrap"],
  ["white-space:nowrap", "whitespace-nowrap"],
  ["overflow-wrap:break-word", "wrap-break-word"],
  ["text-overflow:ellipsis", "text-ellipsis"],
]);

const arbitrary: ReadonlyMap<string, string> = new Map([
  ["width", "w"],
  ["height", "h"],
  ["min-width", "min-w"],
  ["min-height", "min-h"],
  ["max-width", "max-w"],
  ["max-height", "max-h"],
  ["left", "left"],
  ["right", "right"],
  ["top", "top"],
  ["bottom", "bottom"],
  ["padding", "p"],
  ["margin", "m"],
  ["margin-top", "mt"],
  ["margin-right", "mr"],
  ["margin-bottom", "mb"],
  ["margin-left", "ml"],
  ["gap", "gap"],
  ["order", "order"],
  ["flex-grow", "grow"],
  ["flex-shrink", "shrink"],
  ["flex-basis", "basis"],
  ["border-radius", "rounded"],
  ["background-color", "bg"],
  ["color", "text"],
  ["font-size", "text"],
  ["font-weight", "font"],
  ["letter-spacing", "tracking"],
  ["line-height", "leading"],
  ["text-decoration-color", "decoration"],
  ["text-decoration-thickness", "decoration"],
  ["text-underline-offset", "underline-offset"],
  ["z-index", "z"],
  ["opacity", "opacity"],
  ["flex", "flex"],
]);

function encode(value: string): string {
  return value.trim().replace(/\s+/g, "_");
}

function fontFamily(value: string): string {
  const encoded = encode(value).replaceAll('"', "'");

  if (/\s/.test(value) && !encoded.startsWith("'")) return "'" + encoded + "'";

  return encoded;
}

/** Map one normalized kebab-case CSS declaration to a theme-independent Tailwind 4 utility class. */
export function tailwindClass(property: string, value: string): string {
  const trimmed = value.trim();
  const keyword = keywords.get(property + ":" + trimmed);

  if (keyword !== undefined) return keyword;

  if (trimmed.startsWith("var(")) {
    const encoded = encode(trimmed).replaceAll('"', "'");

    if (property === "font-family") return "font-[family-name:" + encoded + "]";

    if (property === "font-weight") return "font-[number:" + encoded + "]";

    if (property === "font-size") return "text-[length:" + encoded + "]";
  }

  if (property === "font-family") return "font-[" + fontFamily(trimmed) + "]";

  if (
    property === "font-variation-settings" ||
    property === "font-feature-settings" ||
    property === "clip-path"
  ) {
    return "[" + property + ":" + encode(trimmed).replaceAll('"', "'") + "]";
  }

  const prefix = arbitrary.get(property);

  if (prefix !== undefined) return prefix + "-[" + encode(trimmed) + "]";

  return "[" + property + ":" + encode(trimmed) + "]";
}
