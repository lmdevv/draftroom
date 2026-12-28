import type { WebSnapshotElementNode, WebSnapshotStyle } from "@draftroom/core";
import { controlLook, looksUntouched } from "./control-look.ts";
import { accentOf, type FormControlDescriptor } from "./import-forms.ts";
import { importColor } from "./import-paint.ts";

const buttonTypes = new Set(["button", "file", "reset", "submit"]);

const fieldTags = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** What a measured form control is, in the words that pasted markup uses for it. */
export function snapshotControl(node: WebSnapshotElementNode): FormControlDescriptor | undefined {
  const { tagName, inputType = "", inputText = "", inputColor, style, level = 0 } = node;

  if (node.inputType === undefined && !fieldTags.has(tagName)) return undefined;
  const accent = accentOf(style.accentColor ?? "");
  const text = inputText.trim();
  const checked = node.checked === true;

  if (tagName === "SELECT")
    return {
      kind: "select",
      chosen: text,
      options: [],
      listbox: false,
      size: 1,
      accent,
      disabled: false,
    };

  switch (inputType) {
    case "checkbox":
    case "radio":
      return { kind: inputType, checked, accent, disabled: false };
    case "range":
      return { kind: "range", fraction: level, accent, disabled: false };
    case "progress":
      return { kind: "progress", fraction: level, indeterminate: false, accent };
    case "meter":
      return { kind: "meter", fraction: level, barColor: "#107c10" };
    case "color":
      return {
        kind: "color",
        swatch: importColor(inputColor ?? "")?.color ?? "#000000",
        disabled: false,
      };
    case "file":
      return { kind: "file", multiple: false, disabled: false };
    default: {
      // Only a hint has a color of its own.
      const hinted = inputColor !== undefined;

      return {
        kind: "text-input",
        value: hinted ? "" : text,
        placeholder: hinted ? text : "",
        multiline: tagName === "TEXTAREA",
        buttonLike: buttonTypes.has(inputType),
        disabled: false,
      };
    }
  }
}

/** Styles of a control as the browser paints them, which differ from the ones that it computes. */
export function paintedStyle({
  tagName,
  inputType = "",
  style,
}: WebSnapshotElementNode): WebSnapshotStyle {
  const button = tagName === "BUTTON" || (tagName === "INPUT" && buttonTypes.has(inputType));

  if ((!button && !fieldTags.has(tagName)) || style.appearance === undefined) return style;
  const kind = tagName === "SELECT" ? "list" : button ? "button" : "field";

  const { radius, ...look } = controlLook(kind, style, {
    native: looksUntouched(kind, style),
    arrow: kind === "list",
  });

  return {
    ...style,
    ...look,
    ...(radius !== undefined && {
      borderTopLeftRadius: radius,
      borderTopRightRadius: radius,
      borderBottomRightRadius: radius,
      borderBottomLeftRadius: radius,
    }),
  };
}
