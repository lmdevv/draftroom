import { Effect, Schema, SchemaTransformation, Struct } from "effect";
import { migrateLegacyBlur } from "./filters.ts";
import { documentSchema, editableRoots, Layer, type LayerId, type Sheet } from "./model.ts";
import { itemStyleProperties } from "./other-styles.ts";
import { updateLayers } from "./resize.ts";
import { prefixedClipboard } from "./transfer.ts";

const paintFields = [
  "fill",
  "fillEnabled",
  "fillStack",
  "fillOpacity",
  "fillBlendMode",
  "outline",
  "opacity",
  "shadows",
  "shadowType",
  "filters",
  "blendMode",
] as const;

const lookFields = [...paintFields, "otherStyles", "otherStylesDisabled"] as const;

const textFields = [
  "fontSize",
  "bold",
  "border",
  "typography",
  "textWrap",
  "keepWords",
  "verticalAlign",
] as const;

const paint = {
  ...Struct.pick(Layer.fields, lookFields),
  stroke: Layer.fields.border,
};

const styleSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("Text"),
    ...paint,
    stroke: Layer.fields.textStroke,
    ...Struct.pick(Layer.fields, textFields),
  }),
  Schema.Struct({
    kind: Schema.Literals(["Frame", "Rectangle"]),
    ...paint,
    radius: Layer.fields.radius,
  }),
  Schema.Struct({ kind: Schema.Literals(["Ellipse", "Path"]), ...paint }),
]);

type LayerStyle = typeof styleSchema.Type;

const legacyBlur = Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)));

const legacyPaint = {
  ...paint,
  blur: legacyBlur,
  backdropBlur: legacyBlur,
};

const legacyStyleSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("Text"),
    ...legacyPaint,
    stroke: Layer.fields.textStroke,
    ...Struct.pick(Layer.fields, textFields),
  }),
  Schema.Struct({
    kind: Schema.Literals(["Frame", "Rectangle"]),
    ...legacyPaint,
    radius: Layer.fields.radius,
  }),
  Schema.Struct({ kind: Schema.Literals(["Ellipse", "Path"]), ...legacyPaint }),
]).check(
  Schema.makeFilter(
    ({ filters, blur, backdropBlur }) =>
      filters === undefined || (blur === undefined && backdropBlur === undefined),
  ),
);

const migratedStyleSchema = legacyStyleSchema.pipe(
  Schema.decodeTo(
    Schema.toType(styleSchema),
    SchemaTransformation.transform({
      decode: (input): LayerStyle => {
        const { blur, backdropBlur, ...rest } = input;

        if (blur === undefined && backdropBlur === undefined) return rest;
        const migrated = migrateLegacyBlur(blur, backdropBlur);

        return migrated === undefined ? rest : { ...rest, filters: migrated };
      },
      encode: (style) => style,
    }),
  ),
);

const clipboard = prefixedClipboard("Draftroom styles v1\n", migratedStyleSchema);

const encode = Schema.encodeEffect(clipboard);

const decode = Schema.decodeEffect(clipboard, { onExcessProperty: "error" });

const decodeSheet = Schema.decodeEffect(documentSchema);

const sameLayer = Schema.toEquivalence(Layer);

type ExtraStyles = Pick<Layer, "otherStyles" | "otherStylesDisabled">;

/** Where a layer stands and how much room it takes is not a part of its look. */
const isPlacement = (property: string): boolean =>
  itemStyleProperties.has(property) || property === "aspect-ratio";

/** The placement of one layer with the look of another. */
function mergeExtraStyles(place: ExtraStyles, look: ExtraStyles): ExtraStyles {
  const styles = [
    ...Object.entries(place.otherStyles ?? {}).filter(([name]) => isPlacement(name)),
    ...Object.entries(look.otherStyles ?? {}).filter(([name]) => !isPlacement(name)),
  ];

  if (styles.length === 0) return {};

  const disabled = [
    ...(place.otherStylesDisabled ?? []).filter(isPlacement),
    ...(look.otherStylesDisabled ?? []).filter((name) => !isPlacement(name)),
  ].toSorted((left, right) => left.localeCompare(right));

  return {
    otherStyles: Object.fromEntries(styles),
    ...(disabled.length > 0 && { otherStylesDisabled: disabled }),
  };
}

function styleFromLayer(layer: Layer): LayerStyle {
  const base = { ...Struct.pick(layer, paintFields), ...mergeExtraStyles({}, layer) };
  const stroke = layer.kind === "Text" ? layer.textStroke : layer.border;
  const common = stroke === undefined ? base : { ...base, stroke };

  switch (layer.kind) {
    case "Text":
      return { ...common, kind: layer.kind, ...Struct.pick(layer, textFields) };
    case "Frame":
    case "Rectangle":
      return { ...common, kind: layer.kind, radius: layer.radius };
    case "Path":
    case "Ellipse":
      return { ...common, kind: layer.kind };
  }

  return layer.kind satisfies never;
}

function applyStyle(layer: Layer, style: LayerStyle): Layer {
  const base = {
    ...Struct.omit(layer, lookFields),
    ...Struct.pick(style, paintFields),
    ...mergeExtraStyles(layer, style),
  };

  if (layer.kind === "Text") {
    const glyphs = Struct.omit(base, ["textStroke"]);

    const next =
      style.stroke === undefined
        ? glyphs
        : {
            ...glyphs,
            textStroke: {
              ...Struct.pick(style.stroke, ["width", "color", "opacity", "enabled"]),
              ...("order" in style.stroke && { order: style.stroke.order }),
            },
          };

    return style.kind === "Text"
      ? { ...Struct.omit(next, textFields), ...Struct.pick(style, textFields) }
      : next;
  }

  const unbordered = Struct.omit(base, ["border"]);

  const next =
    style.stroke === undefined
      ? unbordered
      : {
          ...unbordered,
          border: "order" in style.stroke ? Struct.omit(style.stroke, ["order"]) : style.stroke,
        };

  return layer.kind !== "Ellipse" && layer.kind !== "Path" && "radius" in style
    ? { ...next, radius: style.radius }
    : next;
}

export function encodeStyles(layer: Layer) {
  return encode(styleFromLayer(layer));
}

export const pasteStyles = Effect.fn("style.paste")(function* (
  sheet: Sheet,
  selection: ReadonlySet<LayerId>,
  text: string,
) {
  const style = yield* decode(text);
  const styled = new Set<LayerId>();

  for (const layer of editableRoots(sheet.layers, selection)) {
    if (layer.group === true) continue;

    if (!sameLayer(layer, applyStyle(layer, style))) styled.add(layer.id);
  }

  if (styled.size === 0) return sheet;

  // A new border leaves Relative and Stretch layers another inner size to be a part of.
  const layers = updateLayers(sheet.layers, (layer) =>
    styled.has(layer.id) ? applyStyle(layer, style) : layer,
  );

  return yield* decodeSheet({ ...sheet, layers });
});
