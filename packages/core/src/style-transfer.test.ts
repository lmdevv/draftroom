import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  encodeStyles,
  LayerId,
  newLayer,
  pasteStyles,
  typographyOf,
  type Layer,
  type Sheet,
  type Typography,
} from "./index.ts";

const stylePrefix = "Draftroom styles v1\n";

const box = { x: 10, y: 20, width: 180, height: 90 };

const id = (name: string) => LayerId.make(name);

const make = (
  name: string,
  kind: Layer["kind"],
  extra?: Partial<Layer>,
  parent: LayerId | null = null,
): Layer => ({
  ...newLayer(id(name), kind, box, parent),
  ...extra,
});

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Sheet", layers });

const byId = (sheet: Sheet, target: LayerId): Layer => {
  const found = sheet.layers.find((layer) => layer.id === target);

  assert.isDefined(found);

  return found;
};

const customTypography: Typography = {
  family: "serif",
  weight: 700,
  italic: true,
  lineHeight: "1.4",
  letterSpacing: "0.5px",
  align: "center",
  transform: "uppercase",
  decoration: "underline",
  overflow: "clamp",
  lines: 3,
};

const expectPasteFailure = (sheet: Sheet, selection: ReadonlySet<LayerId>, text: string) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(pasteStyles(sheet, selection, text));
    assert.isTrue(Schema.isSchemaError(error));
  });

const expectEncodeFailure = (layer: Layer) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(encodeStyles(layer));
    assert.isTrue(Schema.isSchemaError(error));
  });

it.effect("round-trips visual styles across kinds with stroke counterparts and radius rules", () =>
  Effect.gen(function* () {
    const sourceText = make("src-text", "Text", {
      fill: "#112233",
      fillEnabled: false,
      opacity: 0.75,
      textStroke: { width: 2, color: "#445566", enabled: false },
      border: { width: 3, color: "#778899", enabled: true },
      fontSize: 36,
      bold: true,
      typography: customTypography,
      radius: 18,
      text: "Source copy",
    });

    const sourceFrame = make("src-frame", "Frame", {
      fill: "#abcdef",
      fillEnabled: true,
      opacity: 0.6,
      border: { width: 4, color: "#102030", enabled: false },
      radius: 14,
    });

    const sourceEllipse = make("src-ellipse", "Ellipse", {
      fill: "#fedcba",
      opacity: 0.85,
      border: { width: 1.5, color: "#010203" },
      radius: 99,
    });

    const targetText = make("dst-text", "Text", {
      name: "Keep Title",
      text: "Keep Body",
      x: 55,
      y: 66,
      width: 240,
      height: 70,
      rotation: 12,
      radius: 5,
      fontSize: 18,
      bold: false,
      border: { width: 1, color: "#aaaaaa", enabled: true },
      typography: { ...customTypography, family: "monospace", weight: 500, italic: false },
    });

    const targetFrame = make("dst-frame", "Frame", {
      radius: 22,
      layout: {
        direction: "column",
        gap: 8,
        padding: 12,
        align: "center",
        justify: "space-between",
      },
      overflow: "scroll",
    });

    const targetRect = make("dst-rect", "Rectangle", { radius: 8, fontSize: 14, bold: true });
    const targetEllipse = make("dst-ellipse", "Ellipse", { radius: 33 });

    const baseSheet = sheetOf([targetText, targetFrame, targetRect, targetEllipse]);
    const allTargets = new Set(baseSheet.layers.map((layer) => layer.id));

    // Text -> Text, Frame, Rectangle, Ellipse (also exercising CRLF normalization)
    const encodedText = yield* encodeStyles(sourceText);

    const crlfText = `${stylePrefix.replace("\n", "\r\n")}${JSON.stringify(
      JSON.parse(encodedText.slice(stylePrefix.length)),
      null,
      2,
    ).replaceAll("\n", "\r\n")}\r\n`;

    const fromText = yield* pasteStyles(baseSheet, allTargets, crlfText);

    const textFromText = byId(fromText, targetText.id);
    assert.equal(textFromText.fill, "#112233");
    assert.equal(textFromText.fillEnabled, false);
    assert.equal(textFromText.opacity, 0.75);
    assert.deepEqual(textFromText.textStroke, { width: 2, color: "#445566", enabled: false });
    assert.deepEqual(textFromText.border, { width: 3, color: "#778899", enabled: true });
    assert.equal(textFromText.fontSize, 36);
    assert.equal(textFromText.bold, true);
    assert.deepEqual(textFromText.typography, customTypography);
    assert.equal(textFromText.text, "Keep Body");
    assert.equal(textFromText.name, "Keep Title");
    assert.equal(textFromText.radius, 5);
    assert.equal(textFromText.x, 55);
    assert.equal(textFromText.rotation, 12);

    for (const target of [targetFrame, targetRect, targetEllipse]) {
      const updated = byId(fromText, target.id);
      assert.equal(updated.fill, "#112233");
      assert.equal(updated.fillEnabled, false);
      assert.equal(updated.opacity, 0.75);
      // Non-text receives Text's textStroke, never Text's box border.
      assert.deepEqual(updated.border, { width: 2, color: "#445566", enabled: false });
      assert.equal(updated.radius, target.radius);
      assert.equal(updated.fontSize, target.fontSize);
      assert.equal(updated.bold, target.bold);
      assert.isFalse("textStroke" in updated);
      assert.isFalse("typography" in updated);
    }

    // Frame -> Text, Frame, Rectangle, Ellipse
    const encodedFrame = yield* encodeStyles(sourceFrame);
    const fromFrame = yield* pasteStyles(baseSheet, allTargets, encodedFrame);

    const textFromFrame = byId(fromFrame, targetText.id);
    assert.equal(textFromFrame.fill, "#abcdef");
    assert.equal(textFromFrame.fillEnabled, true);
    assert.equal(textFromFrame.opacity, 0.6);
    assert.deepEqual(textFromFrame.textStroke, { width: 4, color: "#102030", enabled: false });
    assert.deepEqual(textFromFrame.border, targetText.border);
    assert.equal(textFromFrame.fontSize, targetText.fontSize);
    assert.equal(textFromFrame.bold, targetText.bold);
    assert.deepEqual(textFromFrame.typography, targetText.typography);

    const frameFromFrame = byId(fromFrame, targetFrame.id);
    assert.equal(frameFromFrame.radius, 14);
    assert.deepEqual(frameFromFrame.layout, targetFrame.layout);
    assert.equal(frameFromFrame.overflow, targetFrame.overflow);

    const rectFromFrame = byId(fromFrame, targetRect.id);
    assert.equal(rectFromFrame.radius, 14);
    assert.deepEqual(rectFromFrame.border, { width: 4, color: "#102030", enabled: false });

    const ellipseFromFrame = byId(fromFrame, targetEllipse.id);
    assert.equal(ellipseFromFrame.radius, 33);
    assert.deepEqual(ellipseFromFrame.border, { width: 4, color: "#102030", enabled: false });

    // Ellipse -> Frame/Rectangle keeps radius unchanged
    const encodedEllipse = yield* encodeStyles(sourceEllipse);
    const fromEllipse = yield* pasteStyles(baseSheet, allTargets, encodedEllipse);

    assert.equal(byId(fromEllipse, targetFrame.id).radius, 22);
    assert.equal(byId(fromEllipse, targetRect.id).radius, 8);
    assert.deepEqual(byId(fromEllipse, targetRect.id).border, { width: 1.5, color: "#010203" });
    assert.isFalse("enabled" in (byId(fromEllipse, targetRect.id).border ?? {}));
    assert.deepEqual(byId(fromEllipse, targetText.id).textStroke, { width: 1.5, color: "#010203" });
    assert.deepEqual(byId(fromEllipse, targetText.id).border, targetText.border);
  }),
);

it.effect(
  "never serializes private text, names, IDs, geometry, layout or protection metadata",
  () =>
    Effect.gen(function* () {
      const parent = make("secret-parent-id", "Frame", { name: "Secret Parent" });

      const secretText = make(
        "secret-text-id",
        "Text",
        {
          name: "Private Layer Name",
          text: "Confidential API Token 12345",
          x: 777,
          y: 888,
          width: 333,
          height: 444,
          rotation: 42,
          radius: 19,
          pins: { horizontal: "end", vertical: "stretch" },
          widthSizing: { mode: "fixed", min: 50, max: 500 },
          heightSizing: { mode: "hug", min: 20, max: null },
          hidden: true,
          locked: true,
          fill: "#123456",
          opacity: 0.5,
          fontSize: 24,
          bold: false,
        },
        parent.id,
      );

      const secretFrame = make("secret-frame-id", "Frame", {
        name: "Confidential Frame",
        text: "Hidden Text Field",
        x: 999,
        y: 111,
        width: 222,
        height: 333,
        rotation: 33,
        radius: 6,
        layout: {
          direction: "row",
          gap: 10,
          padding: 16,
          align: "end",
          justify: "space-between",
        },
        overflow: "hidden",
        group: true,
        hidden: true,
        locked: true,
        fill: "#654321",
        opacity: 0.9,
      });

      const secretEllipse = make("secret-ellipse-id", "Ellipse", {
        name: "Secret Circle",
        text: "Do Not Leak",
        radius: 25,
        fill: "#abcdef",
        opacity: 0.4,
      });

      const encodedText = yield* encodeStyles(secretText);
      const encodedFrame = yield* encodeStyles(secretFrame);
      const encodedEllipse = yield* encodeStyles(secretEllipse);

      for (const encoded of [encodedText, encodedFrame, encodedEllipse]) {
        assert.isTrue(encoded.startsWith(stylePrefix));

        for (const secret of [
          "secret-",
          "Private Layer Name",
          "Confidential",
          "Do Not Leak",
          "Hidden Text Field",
          "pins",
          "widthSizing",
          "heightSizing",
          "layout",
          "overflow",
          "group",
          "hidden",
          "locked",
          "rotation",
        ]) {
          assert.isFalse(encoded.includes(secret));
        }
      }

      assert.deepEqual(JSON.parse(encodedText.slice(stylePrefix.length)), {
        kind: "Text",
        fill: "#123456",
        opacity: 0.5,
        fontSize: 24,
        bold: false,
      });
      assert.deepEqual(JSON.parse(encodedFrame.slice(stylePrefix.length)), {
        kind: "Frame",
        fill: "#654321",
        opacity: 0.9,
        radius: 6,
      });
      assert.deepEqual(JSON.parse(encodedEllipse.slice(stylePrefix.length)), {
        kind: "Ellipse",
        fill: "#abcdef",
        opacity: 0.4,
      });
    }),
);

it.effect(
  "rejects invalid prefixes, unknown versions, excess keys at every level and bad values",
  () =>
    Effect.gen(function* () {
      const rect = make("rect", "Rectangle", { fill: "#112233", opacity: 1, radius: 4 });
      const sheet = sheetOf([rect]);
      const selection = new Set([rect.id]);

      const encodedRect = yield* encodeStyles(rect);
      const payload = encodedRect.slice(stylePrefix.length);

      for (const bad of [
        "",
        payload,
        `Draftroom styles v2\n${payload}`,
        `Draftroom styles v0\n${payload}`,
        `Draftroom layers v1\n${payload}`,
        `draftroom styles v1\n${payload}`,
        ` ${encodedRect}`,
        `\n${encodedRect}`,
        `Draftroom styles v1${payload}`,
        `Draftroom styles v1\r${payload}`,
        `Draftroom styles v1\r\r\n${payload}`,
        `${stylePrefix}{broken`,
        `${stylePrefix}[]`,
        `${stylePrefix}null`,
        `${encodedRect}!`,
      ]) {
        yield* expectPasteFailure(sheet, selection, bad);
      }

      // Invalid payload must still fail when selection is empty.
      yield* expectPasteFailure(sheet, new Set(), "Draftroom styles v2\n{}");

      const malformedDtos: readonly unknown[] = [
        // Excess keys at top level & nested stroke/border/typography
        { kind: "Rectangle", fill: "#112233", opacity: 1, radius: 4, extra: true },
        { kind: "Rectangle", fill: "#112233", opacity: 1, radius: 4, name: "leak" },
        {
          kind: "Frame",
          fill: "#112233",
          opacity: 1,
          radius: 4,
          border: { width: 1, color: "#000000" },
        },
        {
          kind: "Rectangle",
          fill: "#112233",
          opacity: 1,
          radius: 4,
          stroke: { width: 1, color: "#000000", extra: true },
        },
        { kind: "Ellipse", fill: "#112233", opacity: 1, radius: 4 },
        { kind: "Ellipse", fill: "#112233", opacity: 1, fontSize: 16 },
        { kind: "Text", fill: "#112233", opacity: 1, fontSize: 16, bold: false, radius: 4 },
        { kind: "Text", fill: "#112233", opacity: 1, fontSize: 16, bold: false, text: "secret" },
        {
          kind: "Text",
          fill: "#112233",
          opacity: 1,
          fontSize: 16,
          bold: false,
          textStroke: { width: 1, color: "#000000" },
        },
        {
          kind: "Text",
          fill: "#112233",
          opacity: 1,
          fontSize: 16,
          bold: false,
          border: { width: 1, color: "#000000", extra: true },
        },
        {
          kind: "Text",
          fill: "#112233",
          opacity: 1,
          fontSize: 16,
          bold: false,
          typography: { ...customTypography, extra: true },
        },
        // Invalid kinds and values
        { kind: "Group", fill: "#112233", opacity: 1, radius: 4 },
        { kind: "Rectangle", fill: "red", opacity: 1, radius: 4 },
        { kind: "Rectangle", fill: "#112233", opacity: 1.5, radius: 4 },
        { kind: "Rectangle", fill: "#112233", opacity: 1, radius: -1 },
        { kind: "Rectangle", fill: "#112233", opacity: 1 },
        { kind: "Text", fill: "#112233", opacity: 1, fontSize: 0, bold: false },
        {
          kind: "Ellipse",
          fill: "#112233",
          opacity: 1,
          stroke: { width: -1, color: "#000000" },
        },
      ];

      for (const dto of malformedDtos) {
        yield* expectPasteFailure(sheet, selection, `${stylePrefix}${JSON.stringify(dto)}`);
      }

      for (const invalidLayer of [
        make("bad-color", "Rectangle", { fill: "blue" }),
        make("bad-opacity", "Ellipse", { opacity: -0.1 }),
        make("bad-radius", "Frame", { radius: -2 }),
        make("bad-font", "Text", { fontSize: 0 }),
      ]) {
        yield* expectEncodeFailure(invalidLayer);
      }
    }),
);

it.effect(
  "targets only editable non-group roots, skips groups and protects descendants in order",
  () =>
    Effect.gen(function* () {
      const source = make("source", "Rectangle", {
        fill: "#224466",
        opacity: 0.7,
        radius: 12,
        border: { width: 2, color: "#111111", enabled: true },
      });

      const card = make("card", "Frame", { fill: "#ffffff", radius: 0 });
      const cardChild = make("card-child", "Rectangle", { fill: "#cccccc" }, card.id);

      const cardLockedChild = make(
        "card-locked",
        "Rectangle",
        { fill: "#dddddd", locked: true },
        card.id,
      );

      const cardHiddenChild = make(
        "card-hidden",
        "Text",
        { fill: "#eeeeee", hidden: true },
        card.id,
      );

      const group = make("group", "Frame", { group: true, fill: "#ffffff", radius: 0 });
      const groupChild = make("group-child", "Rectangle", { fill: "#bbbbbb" }, group.id);

      const lockedFrame = make("locked-frame", "Frame", { locked: true, fill: "#ffffff" });
      const insideLocked = make("inside-locked", "Rectangle", { fill: "#aaaaaa" }, lockedFrame.id);

      const hiddenRect = make("hidden-rect", "Rectangle", { hidden: true, fill: "#999999" });
      const freeEllipse = make("free-ellipse", "Ellipse", { fill: "#888888" });

      const sheet = sheetOf([
        card,
        cardChild,
        cardLockedChild,
        cardHiddenChild,
        group,
        groupChild,
        lockedFrame,
        insideLocked,
        hiddenRect,
        freeEllipse,
      ]);

      const snapshot = structuredClone(sheet);
      const encoded = yield* encodeStyles(source);

      const selection = new Set<LayerId>([
        card.id,
        cardChild.id,
        cardLockedChild.id,
        group.id,
        groupChild.id,
        insideLocked.id,
        hiddenRect.id,
        freeEllipse.id,
      ]);

      const next = yield* pasteStyles(sheet, selection, encoded);

      assert.notStrictEqual(next, sheet);
      assert.deepEqual(sheet, snapshot);
      assert.deepEqual(
        next.layers.map((layer) => layer.id),
        sheet.layers.map((layer) => layer.id),
      );

      // Only card and freeEllipse should change.
      assert.equal(byId(next, card.id).fill, "#224466");
      assert.equal(byId(next, card.id).radius, 12);
      assert.equal(byId(next, freeEllipse.id).fill, "#224466");
      assert.equal(byId(next, freeEllipse.id).radius, freeEllipse.radius);

      // Descendants of selected card, group & its child, and protected nodes stay unchanged.
      for (const unchanged of [
        cardChild,
        cardLockedChild,
        cardHiddenChild,
        group,
        groupChild,
        lockedFrame,
        insideLocked,
        hiddenRect,
      ]) {
        assert.deepEqual(byId(next, unchanged.id), unchanged);
      }

      // Selecting a child inside an unselected editable group styles the child directly.
      const childOnly = yield* pasteStyles(sheet, new Set([groupChild.id]), encoded);
      assert.equal(byId(childOnly, groupChild.id).fill, "#224466");
      assert.deepEqual(byId(childOnly, group.id), group);
    }),
);

it.effect(
  "clears absent optional paints and typography by omission and restores typography defaults",
  () =>
    Effect.gen(function* () {
      const plainBoldText = make("plain-bold", "Text", {
        fill: "#101010",
        opacity: 1,
        fontSize: 28,
        bold: true,
      });

      const plainRegularText = make("plain-regular", "Text", {
        fill: "#202020",
        opacity: 1,
        fontSize: 16,
        bold: false,
      });

      const plainRect = make("plain-rect", "Rectangle", {
        fill: "#303030",
        opacity: 0.9,
        radius: 0,
      });

      const richText = make("rich-text", "Text", {
        fill: "#990000",
        fillEnabled: false,
        opacity: 0.5,
        textStroke: { width: 2, color: "#009900", enabled: true },
        border: { width: 3, color: "#000099", enabled: true },
        fontSize: 40,
        bold: false,
        typography: customTypography,
      });

      const richRect = make("rich-rect", "Rectangle", {
        fill: "#990000",
        fillEnabled: false,
        opacity: 0.5,
        border: { width: 2, color: "#009900", enabled: false },
        radius: 10,
      });

      const sheet = sheetOf([richText, richRect]);

      // Text -> Text with absent optional fields omits keys and restores bold default typography (800).
      const afterBoldText = yield* pasteStyles(
        sheet,
        new Set([richText.id]),
        yield* encodeStyles(plainBoldText),
      );

      const updatedBold = byId(afterBoldText, richText.id);
      assert.isFalse("fillEnabled" in updatedBold);
      assert.isFalse("textStroke" in updatedBold);
      assert.isFalse("border" in updatedBold);
      assert.isFalse("typography" in updatedBold);
      assert.equal(updatedBold.bold, true);
      assert.equal(typographyOf(updatedBold).family, "Inter Variable");
      assert.equal(typographyOf(updatedBold).weight, 800);

      // Regular text without typography resolves to weight 400.
      const afterRegularText = yield* pasteStyles(
        afterBoldText,
        new Set([richText.id]),
        yield* encodeStyles(plainRegularText),
      );

      const updatedRegular = byId(afterRegularText, richText.id);
      assert.isFalse("typography" in updatedRegular);
      assert.equal(updatedRegular.bold, false);
      assert.equal(typographyOf(updatedRegular).weight, 400);

      // Non-text without border/fillEnabled clears textStroke and fillEnabled on Text, keeps box border & typography.
      const afterPlainRect = yield* pasteStyles(
        sheet,
        new Set([richText.id, richRect.id]),
        yield* encodeStyles(plainRect),
      );

      const textFromPlainRect = byId(afterPlainRect, richText.id);
      assert.isFalse("fillEnabled" in textFromPlainRect);
      assert.isFalse("textStroke" in textFromPlainRect);
      assert.deepEqual(textFromPlainRect.border, richText.border);
      assert.deepEqual(textFromPlainRect.typography, richText.typography);

      const rectFromPlainRect = byId(afterPlainRect, richRect.id);
      assert.isFalse("fillEnabled" in rectFromPlainRect);
      assert.isFalse("border" in rectFromPlainRect);
      assert.equal(rectFromPlainRect.radius, 0);
    }),
);

it.effect("returns exact input sheet on no-ops and repeated equal pastes after decode", () =>
  Effect.gen(function* () {
    const styledText = make("styled-text", "Text", {
      fill: "#223344",
      fillEnabled: true,
      opacity: 0.8,
      textStroke: { width: 1.5, color: "#556677", enabled: false },
      border: { width: 2, color: "#8899aa" },
      fontSize: 30,
      bold: true,
      typography: customTypography,
    });

    const styledFrame = make("styled-frame", "Frame", {
      fill: "#112233",
      opacity: 0.9,
      border: { width: 2, color: "#445566", enabled: false },
      radius: 12,
    });

    const targetText = make("target-text", "Text");
    const targetRect = make("target-rect", "Rectangle");
    const group = make("only-group", "Frame", { group: true });
    const locked = make("only-locked", "Rectangle", { locked: true });

    const sheet = sheetOf([styledText, styledFrame, targetText, targetRect, group, locked]);

    const encodedText = yield* encodeStyles(styledText);
    const encodedFrame = yield* encodeStyles(styledFrame);

    // Empty, missing, group-only, and locked-only selections are strict no-ops.
    assert.strictEqual(yield* pasteStyles(sheet, new Set(), encodedText), sheet);
    assert.strictEqual(yield* pasteStyles(sheet, new Set([id("missing")]), encodedText), sheet);
    assert.strictEqual(yield* pasteStyles(sheet, new Set([group.id]), encodedText), sheet);
    assert.strictEqual(yield* pasteStyles(sheet, new Set([locked.id]), encodedText), sheet);

    // Pasting a layer's own freshly-decoded style back onto itself is a strict no-op.
    assert.strictEqual(yield* pasteStyles(sheet, new Set([styledText.id]), encodedText), sheet);
    assert.strictEqual(yield* pasteStyles(sheet, new Set([styledFrame.id]), encodedFrame), sheet);

    // First paste updates targets; second paste of the same payload returns exact previous sheet.
    const first = yield* pasteStyles(sheet, new Set([targetText.id]), encodedText);
    assert.notStrictEqual(first, sheet);
    const second = yield* pasteStyles(first, new Set([targetText.id]), encodedText);
    assert.strictEqual(second, first);

    const rectFirst = yield* pasteStyles(sheet, new Set([targetRect.id]), encodedFrame);
    assert.notStrictEqual(rectFirst, sheet);
    const rectSecond = yield* pasteStyles(rectFirst, new Set([targetRect.id]), encodedFrame);
    assert.strictEqual(rectSecond, rectFirst);

    // Explicit optional key vs omitted key is detected once, then idempotent on repeat.
    const explicitFill = make("explicit-fill", "Rectangle", {
      fill: targetRect.fill,
      fillEnabled: true,
      opacity: targetRect.opacity,
      radius: targetRect.radius,
    });

    const encodedExplicit = yield* encodeStyles(explicitFill);
    const withExplicit = yield* pasteStyles(sheet, new Set([targetRect.id]), encodedExplicit);
    assert.notStrictEqual(withExplicit, sheet);
    assert.equal(byId(withExplicit, targetRect.id).fillEnabled, true);
    assert.strictEqual(
      yield* pasteStyles(withExplicit, new Set([targetRect.id]), encodedExplicit),
      withExplicit,
    );
  }),
);

it.effect(
  "transfers fill, dashed border, radius, shadow, ordered filters, opacity and blend without layout or geometry across box-to-box, box-to-text and text-to-box",
  () =>
    Effect.gen(function* () {
      const boxFilters = [
        { kind: "blur", target: "layer", visible: true, value: 6, unit: "px" },
        { kind: "contrast", target: "layer", visible: true, value: 125, unit: "%" },
        { kind: "blur", target: "backdrop", visible: true, value: 10, unit: "px" },
      ] as const;

      const boxShadows = [
        {
          x: 0,
          y: 8,
          blur: 16,
          spread: 2,
          inset: false,
          visible: true,
          color: "#102030",
          opacity: 0.35,
        },
      ] as const;

      const sourceBox: Layer = {
        ...newLayer(id("src-box"), "Frame", { x: 20, y: 30, width: 320, height: 220 }),
        name: "Source box",
        fill: "#f88a54",
        border: { width: 4, style: "dashed", color: "#124541", enabled: true },
        radius: 18,
        shadows: boxShadows,
        filters: boxFilters,
        opacity: 0.8,
        blendMode: "multiply",
        layout: { direction: "column", gap: 12, padding: 10, align: "start", justify: "start" },
        overflow: "hidden",
      };

      const targetBox: Layer = {
        ...newLayer(id("dst-box"), "Frame", { x: 400, y: 90, width: 180, height: 96 }),
        name: "Target box",
        fill: "#ffffff",
        radius: 4,
        layout: {
          direction: "row",
          gap: 6,
          padding: 16,
          align: "center",
          justify: "space-between",
        },
        overflow: "visible",
      };

      const targetText: Layer = {
        ...newLayer(id("dst-text"), "Text", { x: 400, y: 240, width: 210, height: 48 }),
        name: "Target text",
        text: "Keep copy",
        fill: "#22222a",
        fontSize: 22,
        bold: false,
        border: { width: 1, color: "#999999", enabled: true },
      };

      const textFilters = [
        { kind: "hue-rotate", target: "layer", visible: true, value: 45, unit: "deg" },
        { kind: "saturate", target: "layer", visible: true, value: 140, unit: "%" },
      ] as const;

      const sourceText: Layer = {
        ...newLayer(id("src-text"), "Text", { x: 20, y: 280, width: 260, height: 64 }),
        name: "Source text",
        text: "Headline",
        fill: "#2c5e50",
        opacity: 0.75,
        blendMode: "screen",
        filters: textFilters,
        shadows: boxShadows,
        textStroke: { width: 2, color: "#ffaa00", opacity: 0.9, enabled: true },
        border: { width: 3, style: "dotted", color: "#0000ff", enabled: true },
        fontSize: 40,
        bold: true,
        typography: customTypography,
      };

      const base = sheetOf([sourceBox, targetBox, targetText, sourceText]);

      // Box -> Box
      const fromBox = yield* pasteStyles(
        base,
        new Set([targetBox.id, targetText.id]),
        yield* encodeStyles(sourceBox),
      );

      const pastedBox = byId(fromBox, targetBox.id);
      assert.equal(pastedBox.fill, sourceBox.fill);
      assert.equal(pastedBox.radius, 18);
      assert.equal(pastedBox.opacity, 0.8);
      assert.equal(pastedBox.blendMode, "multiply");
      assert.deepEqual(pastedBox.filters, boxFilters);
      assert.deepEqual(pastedBox.shadows, boxShadows);
      assert.deepEqual(pastedBox.border, sourceBox.border);
      // Untouched geometry & layout
      assert.equal(pastedBox.x, 400);
      assert.equal(pastedBox.y, 90);
      assert.equal(pastedBox.width, 180);
      assert.equal(pastedBox.height, 96);
      assert.deepEqual(pastedBox.layout, targetBox.layout);
      assert.equal(pastedBox.overflow, "visible");

      // Box -> Text
      const pastedText = byId(fromBox, targetText.id);
      assert.equal(pastedText.fill, sourceBox.fill);
      assert.equal(pastedText.opacity, 0.8);
      assert.equal(pastedText.blendMode, "multiply");
      assert.deepEqual(pastedText.filters, boxFilters);
      assert.deepEqual(pastedText.shadows, boxShadows);
      assert.deepEqual(pastedText.textStroke, { width: 4, color: "#124541", enabled: true });
      // Untouched text identity, geometry, typography & text box border
      assert.equal(pastedText.text, "Keep copy");
      assert.equal(pastedText.fontSize, 22);
      assert.equal(pastedText.bold, false);
      assert.deepEqual(pastedText.border, targetText.border);
      assert.equal(pastedText.width, 210);
      assert.equal(pastedText.height, 48);

      // Text -> Box
      const fromText = yield* pasteStyles(
        base,
        new Set([targetBox.id]),
        yield* encodeStyles(sourceText),
      );

      const boxFromText = byId(fromText, targetBox.id);
      assert.equal(boxFromText.fill, sourceText.fill);
      assert.equal(boxFromText.opacity, 0.75);
      assert.equal(boxFromText.blendMode, "screen");
      assert.deepEqual(boxFromText.filters, textFilters);
      assert.deepEqual(boxFromText.shadows, boxShadows);
      assert.deepEqual(boxFromText.border, sourceText.textStroke);
      // Untouched radius, geometry, layout & text-only properties
      assert.equal(boxFromText.radius, 4);
      assert.equal(boxFromText.width, 180);
      assert.equal(boxFromText.height, 96);
      assert.equal(boxFromText.x, 400);
      assert.equal(boxFromText.y, 90);
      assert.deepEqual(boxFromText.layout, targetBox.layout);
      assert.equal(boxFromText.overflow, "visible");
      assert.equal(boxFromText.fontSize, targetBox.fontSize);
      assert.equal(boxFromText.bold, targetBox.bold);
      assert.isFalse("typography" in boxFromText);
    }),
);
