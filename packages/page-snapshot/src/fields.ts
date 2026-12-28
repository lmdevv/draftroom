import type { WebSnapshotElementNode, WebSnapshotOmission } from "@draftroom/core";
import { standInFor } from "./repeated-text.ts";
import { attribute, isInput, isSelect, isTextArea, localName } from "./dom.ts";

/** Where a page comes from. A live page can hold what its visitor typed. A saved file cannot. */
export type PageSource = "live" | "file";

type FieldValues = Pick<
  WebSnapshotElementNode,
  "inputText" | "inputType" | "inputColor" | "checked" | "level"
>;

export type Field = {
  readonly values: FieldValues;
  /** What was left out, for the message. */
  readonly omission?: WebSnapshotOmission;
};

const usualLabels: ReadonlyMap<string, string> = new Map([
  ["submit", "Submit"],
  ["reset", "Reset"],
]);

const buttonTypes = new Set(["submit", "button", "reset"]);

const toggleTypes = new Set(["checkbox", "radio"]);

/** Fields whose length alone tells something. */
const shortSecrets =
  /password|one-time-code|cc-|bday|tel|postal|email|username|name|address|country/i;

/** What the message says about texts that stayed on the page. */
export const typedText = "text in fields" satisfies WebSnapshotOmission;

/** What the message says about boxes and lists that only a person set. */
export const formChoices = "choices in forms" satisfies WebSnapshotOmission;

const filler = "Sample text ";

const longestValue = 4_096;

/** Neutral words that take about the same room as the text they stand for. */
function standIn(length: number): string {
  return filler
    .repeat(Math.ceil(length / filler.length))
    .slice(0, length)
    .trimEnd();
}

const filled = (text: string | undefined) =>
  text === undefined || text.trim() === "" ? undefined : text.trim().slice(0, longestValue);

function placeholderColor(element: Element, win: Window): string | undefined {
  const color = win.getComputedStyle(element, "::placeholder").color;

  return color === "" ? undefined : color;
}

/** Number of an attribute. A browser ignores one that is not a number. */
function numberOf(element: Element, name: string, usual: number): number {
  const value = Number(attribute(element, name) ?? usual);

  return Number.isFinite(value) ? value : usual;
}

function share(value: number, low: number, high: number): number {
  return Number.isFinite(value) && high > low
    ? Math.min(1, Math.max(0, (value - low) / (high - low)))
    : 0;
}

/**
 * Show a text field without its text. React and other libraries write the typed text into the
 * default value too, so no value of the field is known to come from the page.
 */
function readTextField(
  element: HTMLInputElement | HTMLTextAreaElement,
  type: string,
  source: PageSource,
  win: Window,
): Field {
  const inputType = isTextArea(element) ? {} : { inputType: type };
  const placeholder = filled(element.placeholder);
  const { value } = element;
  const secret = type === "password";

  const hint = () => {
    const inputColor = placeholderColor(element, win);

    return {
      ...inputType,
      ...(placeholder !== undefined && { inputText: placeholder }),
      ...(placeholder !== undefined && inputColor !== undefined && { inputColor }),
    };
  };

  if (value === "") return { values: hint() };

  if (source === "file") {
    const text = secret ? undefined : filled(value);

    return { values: text === undefined ? hint() : { ...inputType, inputText: text } };
  }

  if (placeholder !== undefined) return { values: hint(), omission: typedText };
  const hidden = shortSecrets.test(attribute(element, "autocomplete") ?? "");

  return {
    values: {
      ...inputType,
      inputText: secret
        ? "••••••••"
        : hidden
          ? "Sample text"
          : isTextArea(element)
            ? standInFor(value).slice(0, longestValue)
            : standIn(Math.min(value.length, longestValue)),
    },
    omission: typedText,
  };
}

/** Read a form control as the page drew it, without what the visitor entered or chose. */
export function readField(element: Element, source: PageSource, win: Window): Field | undefined {
  if (isTextArea(element)) return readTextField(element, "", source, win);

  if (isSelect(element)) {
    const { options, selectedIndex } = element;
    const shown = source === "file" ? options[selectedIndex] : options[0];
    const text = filled(shown?.label);

    return {
      values: text === undefined ? {} : { inputText: text },
      ...(source === "live" && options.length > 1 && { omission: formChoices }),
    };
  }

  if (!isInput(element)) {
    const name = localName(element);

    if (name !== "progress" && name !== "meter") return undefined;
    const value = numberOf(element, "value", 0);
    const low = numberOf(element, "min", 0);
    const high = numberOf(element, "max", 1);

    return { values: { inputType: name, level: share(value, low, high) } };
  }

  const inputType = element.type.toLowerCase();

  if (buttonTypes.has(inputType)) {
    const usual = usualLabels.get(inputType);
    const label = filled(element.value) ?? usual;

    return { values: { inputType, ...(label !== undefined && { inputText: label }) } };
  }

  if (toggleTypes.has(inputType)) {
    if (source === "file") return { values: { inputType, checked: element.checked } };

    // React writes the choice into the default value too, so it says nothing about the page.
    return { values: { inputType, checked: false }, omission: formChoices };
  }

  if (inputType === "range") {
    if (source === "live") return { values: { inputType, level: 0.5 }, omission: formChoices };
    const low = numberOf(element, "min", 0);
    const high = numberOf(element, "max", 100);

    return { values: { inputType, level: share(element.valueAsNumber, low, high) } };
  }

  if (inputType === "color")
    return source === "live"
      ? { values: { inputType }, omission: formChoices }
      : { values: { inputType, inputColor: element.value.slice(0, 32) } };

  if (inputType === "file") return { values: { inputType, inputText: "Choose file" } };

  if (["date", "month", "week", "time", "datetime-local"].includes(inputType) && source === "live")
    return {
      values: { inputType, inputText: inputType === "time" ? "--:--" : "yyyy-mm-dd" },
      ...(element.value !== "" && { omission: typedText }),
    };

  return readTextField(element, inputType, source, win);
}
