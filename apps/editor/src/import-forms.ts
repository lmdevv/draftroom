import {
  borderInsets,
  newLayer,
  type Border,
  type FrameLayout,
  type Layer,
  type LayerId,
  type VectorPath,
} from "@draftroom/core";
import { importColor } from "./import-paint.ts";
import { textProperties, type ImportedType } from "./import-type.ts";

/** Chromium's standard placeholder ink color. */
const placeholderGray = "#757575";

/** Chromium's default form control accent blue. */
const defaultAccentBlue = "#0075ff";

const controlBorder: Border = { width: 1, color: "#767676", style: "solid" };

const trackBorder: Border = { width: 1, color: "#b2b2b2", style: "solid" };

/** Semantic metadata extracted from a native HTML form control for conversion to native layers. */
export type FormControlDescriptor =
  | {
      readonly kind: "text-input";
      readonly value: string;
      readonly placeholder: string;
      readonly multiline: boolean;
      readonly buttonLike: boolean;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "checkbox";
      readonly checked: boolean;
      readonly accent: string;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "radio";
      readonly checked: boolean;
      readonly accent: string;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "range";
      readonly fraction: number;
      readonly accent: string;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "color";
      readonly swatch: string;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "file";
      readonly multiple: boolean;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "select";
      readonly chosen: string;
      readonly options: readonly { readonly label: string; readonly selected: boolean }[];
      readonly listbox: boolean;
      readonly size: number;
      readonly accent: string;
      readonly disabled: boolean;
    }
  | {
      readonly kind: "progress";
      readonly fraction: number;
      readonly indeterminate: boolean;
      readonly accent: string;
    }
  | {
      readonly kind: "meter";
      readonly fraction: number;
      readonly barColor: string;
    };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseFiniteAttr(element: Element, name: string): number | undefined {
  const raw = element.getAttribute(name);

  if (raw === null || raw.trim() === "") return undefined;
  const parsed = Number(raw);

  return Number.isFinite(parsed) ? parsed : undefined;
}

function accentColorOf(element: HTMLElement): string {
  const raw = element.style.getPropertyValue("accent-color").trim();

  if (raw === "" || raw.toLowerCase() === "auto") return defaultAccentBlue;

  return importColor(raw)?.color ?? defaultAccentBlue;
}

/**
 * Compute Chromium's semantic `<meter>` bar color (green = optimal, amber = suboptimal, red = poor)
 * following the HTML Living Standard `<meter>` optimum/low/high region rules.
 */
export function computeMeterColor(
  rawValue: number,
  rawMin: number,
  rawMax: number,
  rawLow: number | undefined,
  rawHigh: number | undefined,
  rawOptimum: number | undefined,
): string {
  const min = rawMin;
  const max = Math.max(min, rawMax);
  const value = clamp(rawValue, min, max);
  const low = rawLow === undefined ? min : clamp(rawLow, min, max);
  const high = rawHigh === undefined ? max : clamp(rawHigh, low, max);
  const optimum = rawOptimum === undefined ? (min + max) / 2 : clamp(rawOptimum, min, max);

  const regionOf = (point: number): 0 | 1 | 2 => {
    if (point < low) return 0;

    if (point > high) return 2;

    return 1;
  };

  const distance = Math.abs(regionOf(value) - regionOf(optimum));

  if (distance === 0) return "#16a34a";

  if (distance === 1) return "#eab308";

  return "#dc2626";
}

/** Inspect an HTML element and extract its native form control descriptor, if it is one. */
export function describeFormControl(element: HTMLElement): FormControlDescriptor | undefined {
  const tag = element.tagName;
  const disabled = element.hasAttribute("disabled");

  if (tag === "INPUT") {
    const inputType = (element.getAttribute("type") ?? "text").trim().toLowerCase();

    if (inputType === "hidden" || inputType === "password") return undefined;

    if (inputType === "checkbox") {
      return {
        kind: "checkbox",
        checked:
          element.hasAttribute("checked") ||
          (element instanceof HTMLInputElement && element.checked),
        accent: accentColorOf(element),
        disabled,
      };
    }

    if (inputType === "radio") {
      return {
        kind: "radio",
        checked:
          element.hasAttribute("checked") ||
          (element instanceof HTMLInputElement && element.checked),
        accent: accentColorOf(element),
        disabled,
      };
    }

    if (inputType === "range") {
      const min = parseFiniteAttr(element, "min") ?? 0;
      const rawMax = parseFiniteAttr(element, "max") ?? 100;
      const max = rawMax < min ? min : rawMax;
      const rawVal = parseFiniteAttr(element, "value");
      const val = clamp(rawVal ?? min + (max - min) / 2, min, max);
      const fraction = max > min ? clamp((val - min) / (max - min), 0, 1) : 0.5;

      return { kind: "range", fraction, accent: accentColorOf(element), disabled };
    }

    if (inputType === "color") {
      const raw = element.getAttribute("value") ?? "#000000";
      const swatch = importColor(raw)?.color ?? "#000000";

      return { kind: "color", swatch, disabled };
    }

    if (inputType === "file") {
      return { kind: "file", multiple: element.hasAttribute("multiple"), disabled };
    }

    const buttonLike = inputType === "submit" || inputType === "reset" || inputType === "button";
    const attrVal = element.getAttribute("value");

    const value =
      attrVal ??
      (element instanceof HTMLInputElement && element.value !== ""
        ? element.value
        : inputType === "submit"
          ? "Submit"
          : inputType === "reset"
            ? "Reset"
            : "");

    const placeholder = element.getAttribute("placeholder") ?? "";

    return {
      kind: "text-input",
      value,
      placeholder,
      multiline: false,
      buttonLike,
      disabled,
    };
  }

  if (tag === "TEXTAREA") {
    const value =
      element instanceof HTMLTextAreaElement && element.value !== ""
        ? element.value
        : element.textContent;

    return {
      kind: "text-input",
      value,
      placeholder: element.getAttribute("placeholder") ?? "",
      multiline: true,
      buttonLike: false,
      disabled,
    };
  }

  if (tag === "SELECT") {
    const optionEls = Array.from(element.querySelectorAll("option"));

    const options = optionEls.map((option) => ({
      label: (option.getAttribute("label") ?? option.textContent).trim(),
      selected: option.hasAttribute("selected") || option.selected,
      disabled: option.hasAttribute("disabled"),
    }));

    const selected =
      options.find((opt) => opt.selected) ?? options.find((opt) => !opt.disabled) ?? options[0];

    const sizeAttr = parseFiniteAttr(element, "size");
    const size = sizeAttr !== undefined && sizeAttr > 1 ? Math.round(sizeAttr) : 1;
    const listbox = element.hasAttribute("multiple") || size > 1;

    return {
      kind: "select",
      chosen: selected?.label ?? "",
      options: options.map(({ label, selected: isSel }) => ({ label, selected: isSel })),
      listbox,
      size: listbox ? Math.max(size, Math.min(4, Math.max(1, options.length))) : 1,
      accent: accentColorOf(element),
      disabled,
    };
  }

  if (tag === "PROGRESS") {
    const rawMax = parseFiniteAttr(element, "max");
    const max = rawMax !== undefined && rawMax > 0 ? rawMax : 1;
    const rawVal = parseFiniteAttr(element, "value");
    const indeterminate = rawVal === undefined;
    const fraction = indeterminate ? 0.35 : clamp(rawVal / max, 0, 1);

    return { kind: "progress", fraction, indeterminate, accent: accentColorOf(element) };
  }

  if (tag === "METER") {
    const min = parseFiniteAttr(element, "min") ?? 0;
    const rawMax = parseFiniteAttr(element, "max") ?? 1;
    const max = Math.max(min, rawMax);
    const rawVal = parseFiniteAttr(element, "value") ?? 0;
    const value = clamp(rawVal, min, max);
    const low = parseFiniteAttr(element, "low");
    const high = parseFiniteAttr(element, "high");
    const optimum = parseFiniteAttr(element, "optimum");
    const fraction = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
    const barColor = computeMeterColor(value, min, max, low, high, optimum);

    return { kind: "meter", fraction, barColor };
  }

  return undefined;
}

/** Default box dimensions for a form control when CSS width/height are unauthored. */
export type DefaultControlSize = {
  readonly width: number;
  readonly height: number;
  readonly hugWidth?: boolean;
  readonly hugHeight?: boolean;
};

/** Compute Chromium-matched default box dimensions for a form control. */
export function defaultControlDimensions(
  element: HTMLElement,
  descriptor: FormControlDescriptor,
  fontSize: number,
): DefaultControlSize {
  const line = Math.ceil(fontSize * 1.2);

  switch (descriptor.kind) {
    case "checkbox":
    case "radio":
      return { width: 13, height: 13 };
    case "range":
      return { width: 129, height: 16 };
    case "color":
      return { width: 44, height: 23 };
    case "file":
      return { width: 220, height: Math.max(22, line + 6), hugWidth: true, hugHeight: true };
    case "progress":
      return { width: 160, height: 10 };
    case "meter":
      return { width: 80, height: 12 };
    case "select":
      if (descriptor.listbox) {
        return {
          width: 140,
          height: Math.max(48, descriptor.size * (line + 4) + 6),
        };
      }

      return {
        width: 120,
        height: Math.max(21, line + 4),
        hugWidth: true,
        hugHeight: true,
      };
    case "text-input":
      if (descriptor.multiline) {
        const colsAttr = parseFiniteAttr(element, "cols");
        const rowsAttr = parseFiniteAttr(element, "rows");
        const cols = colsAttr !== undefined && colsAttr > 0 ? colsAttr : 20;
        const rows = rowsAttr !== undefined && rowsAttr > 0 ? rowsAttr : 2;

        return {
          width: Math.round(cols * 8 + 18),
          height: Math.round(rows * line + 8),
        };
      }

      if (descriptor.buttonLike) {
        return { width: 80, height: Math.max(22, line + 6), hugWidth: true, hugHeight: true };
      }

      return { width: 177, height: Math.max(21, line + 4) };
  }

  return descriptor satisfies never;
}

/** Default native look of a form control frame before user inline styles override it. */
export type DefaultControlAppearance = {
  readonly fill?: string;
  readonly border?: Border;
  readonly radius?: number;
  readonly layout: FrameLayout;
  readonly overflow: "hidden" | "visible" | "scroll";
};

/** Resolve Chromium-matched default paint, border, radius, and layout for a form control frame. */
export function defaultControlAppearance(
  descriptor: FormControlDescriptor,
  width: number,
  height: number,
): DefaultControlAppearance {
  switch (descriptor.kind) {
    case "checkbox":
      return {
        fill: descriptor.checked ? descriptor.accent : "#ffffff",
        ...(!descriptor.checked && { border: controlBorder }),
        radius: 3,
        layout: { direction: "row", align: "center", justify: "center", gap: 0, padding: 0 },
        overflow: "hidden",
      };
    case "radio":
      return {
        fill: "#ffffff",
        border: descriptor.checked
          ? { width: 1, color: descriptor.accent, style: "solid" }
          : controlBorder,
        radius: Math.max(1, Math.round(Math.min(width, height) / 2)),
        layout: { direction: "row", align: "center", justify: "center", gap: 0, padding: 0 },
        overflow: "hidden",
      };
    case "range":
      return {
        layout: { direction: "free", align: "start", justify: "start", gap: 0, padding: 0 },
        overflow: "visible",
      };
    case "color":
      return {
        fill: "#efefef",
        border: controlBorder,
        radius: 2,
        layout: {
          direction: "row",
          align: "center",
          justify: "center",
          gap: 0,
          padding: 2,
          paddingSides: { right: 4, bottom: 2, left: 4 },
        },
        overflow: "hidden",
      };
    case "file":
      return {
        layout: { direction: "row", align: "center", justify: "start", gap: 6, padding: 0 },
        overflow: "visible",
      };
    case "progress":
    case "meter":
      return {
        fill: "#efefef",
        border: trackBorder,
        radius: Math.max(1, Math.round(height / 2)),
        layout: { direction: "free", align: "start", justify: "start", gap: 0, padding: 0 },
        overflow: "hidden",
      };
    case "select":
      if (descriptor.listbox) {
        return {
          fill: "#ffffff",
          border: controlBorder,
          radius: 2,
          layout: { direction: "column", align: "start", justify: "start", gap: 0, padding: 2 },
          overflow: "hidden",
        };
      }

      return {
        fill: "#efefef",
        border: controlBorder,
        radius: 2,
        layout: {
          direction: "row",
          align: "center",
          justify: "space-between",
          gap: 8,
          padding: 2,
          paddingSides: { right: 6, bottom: 2, left: 6 },
        },
        overflow: "hidden",
      };
    case "text-input":
      if (descriptor.multiline) {
        return {
          fill: "#ffffff",
          border: controlBorder,
          radius: 2,
          layout: { direction: "column", align: "start", justify: "start", gap: 0, padding: 2 },
          overflow: "hidden",
        };
      }

      if (descriptor.buttonLike) {
        return {
          fill: "#efefef",
          border: controlBorder,
          radius: 2,
          layout: {
            direction: "row",
            align: "center",
            justify: "center",
            gap: 0,
            padding: 2,
            paddingSides: { right: 6, bottom: 2, left: 6 },
          },
          overflow: "hidden",
        };
      }

      return {
        fill: "#ffffff",
        border: controlBorder,
        radius: 2,
        layout: {
          direction: "row",
          align: "center",
          justify: "start",
          gap: 0,
          padding: 1,
          paddingSides: { right: 4, bottom: 1, left: 4 },
        },
        overflow: "hidden",
      };
  }

  return descriptor satisfies never;
}

function makePathLayer(
  id: LayerId,
  parentId: LayerId,
  name: string,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  path: VectorPath,
  paint: { readonly fill?: string; readonly stroke?: Border },
): Layer {
  const base = newLayer(id, "Path", box, parentId);

  return {
    ...base,
    name,
    path,
    fill: paint.fill ?? base.fill,
    fillEnabled: paint.fill !== undefined,
    ...(paint.stroke !== undefined && { border: paint.stroke }),
  };
}

/** Build the editable vector disclosure triangle for a `<details>` / `<summary>` row. */
export function buildDetailsTriangle(
  parentId: LayerId,
  open: boolean,
  color: string,
  fresh: () => LayerId,
): Layer {
  const nodes = open
    ? [
        { x: 1, y: 2 },
        { x: 7, y: 2 },
        { x: 4, y: 7 },
      ]
    : [
        { x: 2, y: 1 },
        { x: 7, y: 4 },
        { x: 2, y: 7 },
      ];

  return makePathLayer(
    fresh(),
    parentId,
    "Disclosure",
    { x: 0, y: 0, width: 8, height: 8 },
    { width: 8, height: 8, closed: true, nodes },
    { fill: color },
  );
}

/** Build the editable child layers that depict a native form control inside `parent`. */
export function buildFormControlChildren(
  parent: Layer,
  descriptor: FormControlDescriptor,
  textType: ImportedType,
  fresh: () => LayerId,
): readonly Layer[] {
  const insets = borderInsets(parent.border);
  const innerW = Math.max(1, parent.width - insets.left - insets.right);
  const innerH = Math.max(1, parent.height - insets.top - insets.bottom);
  const textProps = textProperties(textType);
  const lineH = Math.max(1, Math.ceil(textType.fontSize * 1.2));

  switch (descriptor.kind) {
    case "checkbox": {
      if (!descriptor.checked) return [];
      const markW = Math.max(6, Math.round(innerW * 0.78));
      const markH = Math.max(5, Math.round(innerH * 0.62));
      const strokeW = Math.max(1.5, Number((Math.min(innerW, innerH) * 0.15).toFixed(2)));

      return [
        makePathLayer(
          fresh(),
          parent.id,
          "Checkmark",
          { x: 0, y: 0, width: markW, height: markH },
          {
            width: markW,
            height: markH,
            closed: false,
            nodes: [
              { x: Number((markW * 0.12).toFixed(2)), y: Number((markH * 0.55).toFixed(2)) },
              { x: Number((markW * 0.4).toFixed(2)), y: Number((markH * 0.88).toFixed(2)) },
              { x: Number((markW * 0.88).toFixed(2)), y: Number((markH * 0.15).toFixed(2)) },
            ],
            lineCap: "round",
            lineJoin: "round",
          },
          { stroke: { width: strokeW, color: "#ffffff", style: "solid" } },
        ),
      ];
    }

    case "radio": {
      if (!descriptor.checked) return [];
      const dot = Math.max(4, Math.round(Math.min(innerW, innerH) * 0.58));

      return [
        {
          ...newLayer(fresh(), "Ellipse", { x: 0, y: 0, width: dot, height: dot }, parent.id),
          name: "Dot",
          fill: descriptor.accent,
          fillEnabled: true,
        },
      ];
    }

    case "range": {
      const trackH = Math.max(4, Math.min(8, Math.round(innerH * 0.35)));
      const trackY = Math.round((innerH - trackH) / 2);
      const trackRadius = Math.max(1, Math.round(trackH / 2));
      const thumbSize = Math.max(10, Math.min(innerH, 16));
      const thumbX = Math.round(descriptor.fraction * Math.max(0, innerW - thumbSize));
      const thumbY = Math.round((innerH - thumbSize) / 2);
      const activeW = Math.round(descriptor.fraction * innerW);

      const children: Layer[] = [
        {
          ...newLayer(
            fresh(),
            "Rectangle",
            { x: 0, y: trackY, width: innerW, height: trackH },
            parent.id,
          ),
          name: "Track",
          fill: "#efefef",
          fillEnabled: true,
          border: trackBorder,
          radius: trackRadius,
        },
      ];

      if (activeW >= 1) {
        children.push({
          ...newLayer(
            fresh(),
            "Rectangle",
            { x: 0, y: trackY, width: activeW, height: trackH },
            parent.id,
          ),
          name: "Fill",
          fill: descriptor.accent,
          fillEnabled: true,
          radius: trackRadius,
        });
      }

      children.push({
        ...newLayer(
          fresh(),
          "Ellipse",
          { x: thumbX, y: thumbY, width: thumbSize, height: thumbSize },
          parent.id,
        ),
        name: "Thumb",
        fill: descriptor.accent,
        fillEnabled: true,
      });

      return children;
    }

    case "color": {
      return [
        {
          ...newLayer(
            fresh(),
            "Rectangle",
            { x: 0, y: 0, width: Math.max(1, innerW - 8), height: Math.max(1, innerH - 4) },
            parent.id,
          ),
          name: "Swatch",
          fill: descriptor.swatch,
          fillEnabled: true,
          widthSizing: { mode: "fill", min: null, max: null },
          heightSizing: { mode: "fill", min: null, max: null },
        },
      ];
    }

    case "file": {
      const uiFont = Math.min(textType.fontSize, 13);
      const uiLine = Math.max(1, Math.ceil(uiFont * 1.2));
      const uiType = { ...textProps, fontSize: uiFont };
      const buttonLabel = descriptor.multiple ? "Choose Files" : "Choose File";
      const buttonId = fresh();

      const buttonFrame: Layer = {
        ...newLayer(buttonId, "Frame", { x: 0, y: 0, width: 92, height: uiLine + 6 }, parent.id),
        name: buttonLabel,
        fill: "#efefef",
        fillEnabled: true,
        border: controlBorder,
        radius: 2,
        layout: {
          direction: "row",
          align: "center",
          justify: "center",
          gap: 0,
          padding: 2,
          paddingSides: { right: 6, bottom: 2, left: 6 },
        },
        overflow: "hidden",
        widthSizing: { mode: "hug", min: null, max: null },
        heightSizing: { mode: "hug", min: null, max: null },
      };

      const buttonText: Layer = {
        ...newLayer(fresh(), "Text", { x: 0, y: 0, width: 80, height: uiLine }, buttonId),
        ...uiType,
        name: buttonLabel,
        text: buttonLabel,
        widthSizing: { mode: "hug", min: null, max: null },
        heightSizing: { mode: "hug", min: null, max: null },
      };

      const statusText: Layer = {
        ...newLayer(fresh(), "Text", { x: 0, y: 0, width: 100, height: uiLine }, parent.id),
        ...uiType,
        name: "File status",
        text: "No file chosen",
        widthSizing: { mode: "hug", min: null, max: null },
        heightSizing: { mode: "hug", min: null, max: null },
      };

      return [buttonFrame, buttonText, statusText];
    }

    case "progress": {
      const barW = Math.round(innerW * descriptor.fraction);

      if (barW < 1) return [];
      const barX = descriptor.indeterminate ? Math.round(innerW * 0.25) : 0;

      return [
        {
          ...newLayer(
            fresh(),
            "Rectangle",
            { x: barX, y: 0, width: barW, height: innerH },
            parent.id,
          ),
          name: "Bar",
          fill: descriptor.accent,
          fillEnabled: true,
          radius: Math.max(1, Math.round(innerH / 2)),
        },
      ];
    }

    case "meter": {
      const barW = Math.round(innerW * descriptor.fraction);

      if (barW < 1) return [];

      return [
        {
          ...newLayer(fresh(), "Rectangle", { x: 0, y: 0, width: barW, height: innerH }, parent.id),
          name: "Bar",
          fill: descriptor.barColor,
          fillEnabled: true,
          radius: Math.max(1, Math.round(innerH / 2)),
        },
      ];
    }

    case "select": {
      if (descriptor.listbox) {
        const layers: Layer[] = [];

        for (const opt of descriptor.options) {
          const rowId = fresh();

          layers.push({
            ...newLayer(
              rowId,
              "Frame",
              { x: 0, y: 0, width: innerW, height: lineH + 4 },
              parent.id,
            ),
            name: opt.label || "Option",
            fill: opt.selected ? descriptor.accent : "#ffffff",
            fillEnabled: opt.selected,
            layout: {
              direction: "row",
              align: "center",
              justify: "start",
              gap: 0,
              padding: 2,
              paddingSides: { right: 4, bottom: 2, left: 4 },
            },
            overflow: "hidden",
            widthSizing: { mode: "fill", min: null, max: null },
            heightSizing: { mode: "hug", min: null, max: null },
          });

          layers.push({
            ...newLayer(fresh(), "Text", { x: 0, y: 0, width: innerW, height: lineH }, rowId),
            ...textProps,
            ...(opt.selected && { fill: "#ffffff", fillEnabled: true, fillOpacity: 1 }),
            name: opt.label || "Option",
            text: opt.label,
            widthSizing: { mode: "hug", min: null, max: null },
            heightSizing: { mode: "hug", min: null, max: null },
          });
        }

        return layers;
      }

      const label: Layer = {
        ...newLayer(
          fresh(),
          "Text",
          { x: 0, y: 0, width: Math.max(1, innerW - 18), height: lineH },
          parent.id,
        ),
        ...textProps,
        name: descriptor.chosen || "Option",
        text: descriptor.chosen,
        widthSizing: { mode: "hug", min: null, max: null },
        heightSizing: { mode: "hug", min: null, max: null },
      };

      const chevron = makePathLayer(
        fresh(),
        parent.id,
        "Chevron",
        { x: 0, y: 0, width: 8, height: 5 },
        {
          width: 8,
          height: 5,
          closed: false,
          nodes: [
            { x: 1, y: 1 },
            { x: 4, y: 4 },
            { x: 7, y: 1 },
          ],
          lineCap: "round",
          lineJoin: "round",
        },
        { stroke: { width: 1.5, color: textType.fill, style: "solid" } },
      );

      return [label, chevron];
    }

    case "text-input": {
      const showingPlaceholder = descriptor.value === "" && descriptor.placeholder !== "";
      const content = descriptor.value !== "" ? descriptor.value : descriptor.placeholder;

      const label: Layer = {
        ...newLayer(
          fresh(),
          "Text",
          { x: 0, y: 0, width: Math.max(1, innerW), height: lineH },
          parent.id,
        ),
        ...textProps,
        ...(showingPlaceholder && { fill: placeholderGray, fillEnabled: true, fillOpacity: 1 }),
        name: content ? content.slice(0, 32) : "Text",
        text: content,
        widthSizing: {
          mode: descriptor.multiline ? "fill" : "hug",
          min: null,
          max: null,
        },
        heightSizing: { mode: "hug", min: null, max: null },
      };

      return [label];
    }
  }

  return descriptor satisfies never;
}
