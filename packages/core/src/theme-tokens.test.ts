import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  changeColorToken,
  changeNumberVariable,
  changeTheme,
  changeThemeToken,
  changeTypographyToken,
  ColorTokenId,
  convertNumberVariableKind,
  encodeTheme,
  exportTokens,
  fromSheet,
  importTokens,
  isDesign,
  LayerId,
  newLayer,
  NumberVariableId,
  pasteTheme,
  readDesign,
  reconcileTokens,
  ThemeModeId,
  ThemeTokenId,
  typographyOf,
  TypographyTokenId,
  writeDesign,
  type DesignFile,
  type Layer,
} from "./index.ts";

function makeBaseDoc() {
  const frameId = LayerId.make("frame-1");
  const rectId = LayerId.make("rect-1");
  const textId = LayerId.make("text-1");

  const frame: Layer = {
    ...newLayer(frameId, "Frame", { x: 0, y: 0, width: 480, height: 320 }),
    name: "Card",
    fill: "#f5f5f5",
    radius: 12,
    layout: {
      direction: "row",
      gap: 16,
      padding: 24,
      align: "start",
      justify: "start",
      wrap: { enabled: true, gap: 12, align: "start" },
    },
  };

  const rect: Layer = {
    ...newLayer(rectId, "Rectangle", { x: 0, y: 0, width: 120, height: 80 }, frameId),
    name: "Swatch",
    fill: "#2563eb",
    radius: 8,
  };

  const text: Layer = {
    ...newLayer(textId, "Text", { x: 0, y: 0, width: 200, height: 40 }, frameId),
    name: "Title",
    text: "Draftroom",
    fill: "#111827",
    fontSize: 20,
    bold: false,
  };

  const file = fromSheet({ version: 1, name: "Tokens Spec", layers: [frame, rect, text] });

  return { file, frameId, rectId, textId };
}

describe("typed theme tokens", () => {
  it.effect("defines, edits, aliases, overrides, reorders, and deletes all 10 typed kinds", () =>
    Effect.gen(function* () {
      const { file: base } = makeBaseDoc();
      const night = ThemeModeId.make("night");
      let file = yield* changeTheme(base, { kind: "create", id: night, name: "Night" });

      const ids = {
        opacity: ThemeTokenId.make("muted"),
        radius: ThemeTokenId.make("md-radius"),
        spacing: ThemeTokenId.make("md-space"),
        container: ThemeTokenId.make("md-container"),
        breakpoint: ThemeTokenId.make("md-bp"),
        fontFamily: ThemeTokenId.make("sans"),
        fontWeight: ThemeTokenId.make("bold"),
        fontSize: ThemeTokenId.make("lg-text"),
        lineHeight: ThemeTokenId.make("relaxed"),
        letterSpacing: ThemeTokenId.make("tight"),
      };

      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "opacity",
        id: ids.opacity,
        name: "md",
        value: 50,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "radius",
        id: ids.radius,
        name: "md",
        value: 8,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "spacing",
        id: ids.spacing,
        name: "md",
        value: 16,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "container",
        id: ids.container,
        name: "md",
        value: 448,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "breakpoint",
        id: ids.breakpoint,
        name: "md",
        value: 768,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "fontFamily",
        id: ids.fontFamily,
        name: "sans",
        value: "Inter Variable",
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "fontWeight",
        id: ids.fontWeight,
        name: "bold",
        value: 700,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "fontSize",
        id: ids.fontSize,
        name: "lg",
        value: 18,
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "lineHeight",
        id: ids.lineHeight,
        name: "relaxed",
        value: "1.625",
      });
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "letterSpacing",
        id: ids.letterSpacing,
        name: "tight",
        value: "-2.5%",
      });

      assert.strictEqual(file.themeTokens?.length, 10);
      assert.isTrue(isDesign(file));

      // Same name ("md") allowed across distinct kinds, rejected within the same kind.
      const dupErr = yield* Effect.flip(
        changeThemeToken(file, {
          kind: "define",
          tokenKind: "radius",
          id: ThemeTokenId.make("dup-radius"),
          name: "MD",
          value: 12,
        }),
      );

      assert.include(dupErr.reason, "already exists");

      // Add a second radius token, alias it, override on night, reorder within radius, then delete.
      const secondRadius = ThemeTokenId.make("lg-radius");
      file = yield* changeThemeToken(file, {
        kind: "define",
        tokenKind: "radius",
        id: secondRadius,
        name: "lg",
        value: 16,
      });
      file = yield* changeThemeToken(file, {
        kind: "edit",
        id: ids.radius,
        name: "md",
        value: 4,
        modeId: night,
      });
      file = yield* changeThemeToken(file, {
        kind: "alias",
        id: secondRadius,
        name: "lg",
        target: ids.radius,
      });

      const aliased = file.themeTokens?.find((t) => t.id === secondRadius);
      assert.strictEqual(aliased?.alias, ids.radius);
      assert.strictEqual(aliased?.value, 8);
      assert.deepEqual(aliased?.overrides, [{ modeId: night, value: 4 }]);

      // Cross-kind alias is rejected.
      const crossErr = yield* Effect.flip(
        changeThemeToken(file, {
          kind: "alias",
          id: secondRadius,
          name: "lg",
          target: ids.spacing,
        }),
      );

      assert.include(crossErr.reason, "same kind");

      // Reorder within radius kind.
      file = yield* changeThemeToken(file, { kind: "reorder", id: secondRadius, index: 0 });
      const radiusOrder = file.themeTokens?.filter((t) => t.kind === "radius").map((t) => t.id);
      assert.deepEqual(radiusOrder, [secondRadius, ids.radius]);

      // Round-trip through JSON, theme clipboard, and token-file JSON.
      const encoded = yield* writeDesign(file);
      const reopened = yield* readDesign(encoded);
      assert.deepEqual(reopened, file);

      const clip = yield* encodeTheme(file);
      const blank = fromSheet({ version: 1, name: "Target", layers: [] });
      const pasted = yield* pasteTheme(blank, clip);
      assert.strictEqual(pasted.summary.themeTokens, 11);
      assert.isTrue(isDesign(pasted.design));

      const dtcg = yield* exportTokens(file);
      const imported = (yield* importTokens(blank, dtcg)).design;
      assert.strictEqual(imported.themeTokens?.length, 11);
      assert.isTrue(isDesign(imported));

      // Delete original radius: alias unlinks and keeps its value.
      file = yield* changeThemeToken(file, { kind: "delete", id: ids.radius });
      const unlinked = file.themeTokens?.find((t) => t.id === secondRadius);
      assert.isUndefined(unlinked?.alias);
      assert.strictEqual(unlinked?.value, 8);
    }),
  );

  it.effect(
    "binds every bindable kind, propagates edits, preserves value on delete, and blocks breakpoint binding",
    () =>
      Effect.gen(function* () {
        const { file: base, frameId, rectId, textId } = makeBaseDoc();
        let file = base;

        const opId = ThemeTokenId.make("op-half");
        const radId = ThemeTokenId.make("rad-lg");
        const spId = ThemeTokenId.make("sp-lg");
        const ctrId = ThemeTokenId.make("ctr-sm");
        const ctrMaxId = ThemeTokenId.make("ctr-lg");
        const bpId = ThemeTokenId.make("bp-md");
        const ffId = ThemeTokenId.make("ff-serif");
        const fwId = ThemeTokenId.make("fw-bold");
        const fsId = ThemeTokenId.make("fs-xl");
        const lhId = ThemeTokenId.make("lh-loose");
        const lsId = ThemeTokenId.make("ls-wide");

        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "opacity",
          id: opId,
          name: "half",
          value: 50,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "radius",
          id: radId,
          name: "lg",
          value: 20,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "spacing",
          id: spId,
          name: "lg",
          value: 28,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "container",
          id: ctrId,
          name: "sm",
          value: 320,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "container",
          id: ctrMaxId,
          name: "lg",
          value: 640,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "breakpoint",
          id: bpId,
          name: "md",
          value: 768,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "fontFamily",
          id: ffId,
          name: "serif",
          value: "Source Serif 4 Variable",
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "fontWeight",
          id: fwId,
          name: "bold",
          value: 700,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "fontSize",
          id: fsId,
          name: "xl",
          value: 24,
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "lineHeight",
          id: lhId,
          name: "loose",
          value: "1.8",
        });
        file = yield* changeThemeToken(file, {
          kind: "define",
          tokenKind: "letterSpacing",
          id: lsId,
          name: "wide",
          value: "4%",
        });

        // Bind every bindable property.
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: opId,
          layerId: rectId,
          property: "opacity",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: opId,
          layerId: rectId,
          property: "fillOpacity",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: radId,
          layerId: rectId,
          property: "radius",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: spId,
          layerId: frameId,
          property: "padding",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: spId,
          layerId: frameId,
          property: "gap",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: spId,
          layerId: frameId,
          property: "lineGap",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: ctrId,
          layerId: frameId,
          property: "width",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: ctrId,
          layerId: frameId,
          property: "minWidth",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: ctrMaxId,
          layerId: frameId,
          property: "maxWidth",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: ffId,
          layerId: textId,
          property: "fontFamily",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: fwId,
          layerId: textId,
          property: "fontWeight",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: fsId,
          layerId: textId,
          property: "fontSize",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: lhId,
          layerId: textId,
          property: "lineHeight",
        });
        file = yield* changeThemeToken(file, {
          kind: "bind",
          id: lsId,
          layerId: textId,
          property: "letterSpacing",
        });

        // Breakpoint cannot be bound to width or any other property.
        const bpErr = yield* Effect.flip(
          changeThemeToken(file, { kind: "bind", id: bpId, layerId: frameId, property: "width" }),
        );

        assert.include(bpErr.reason, "does not match");

        // Min width > max width rejected on edit.
        const limitErr = yield* Effect.flip(
          changeThemeToken(file, { kind: "edit", id: ctrId, name: "sm", value: 900 }),
        );

        assert.include(limitErr.reason, "Min width cannot exceed max width");

        // Edit tokens and verify layers follow.
        file = yield* changeThemeToken(file, { kind: "edit", id: opId, name: "half", value: 75 });
        file = yield* changeThemeToken(file, { kind: "edit", id: radId, name: "lg", value: 14 });
        file = yield* changeThemeToken(file, { kind: "edit", id: spId, name: "lg", value: 36 });
        file = yield* changeThemeToken(file, { kind: "edit", id: ctrId, name: "sm", value: 400 });
        file = yield* changeThemeToken(file, {
          kind: "edit",
          id: ffId,
          name: "serif",
          value: "JetBrains Mono Variable",
        });
        file = yield* changeThemeToken(file, { kind: "edit", id: fwId, name: "bold", value: 600 });
        file = yield* changeThemeToken(file, { kind: "edit", id: fsId, name: "xl", value: 30 });
        file = yield* changeThemeToken(file, {
          kind: "edit",
          id: lhId,
          name: "loose",
          value: "1.4",
        });
        file = yield* changeThemeToken(file, {
          kind: "edit",
          id: lsId,
          name: "wide",
          value: "2px",
        });

        const layers = activePage(file).layers;
        const frame = layers.find((l) => l.id === frameId);
        const rect = layers.find((l) => l.id === rectId);
        const text = layers.find((l) => l.id === textId);

        assert.strictEqual(rect?.opacity, 0.75);
        assert.strictEqual(rect?.fillOpacity, 0.75);
        assert.strictEqual(rect?.radius, 14);
        assert.strictEqual(frame?.layout?.padding, 36);
        assert.strictEqual(frame?.layout?.gap, 36);
        assert.strictEqual(frame?.layout?.wrap?.gap, 36);
        assert.strictEqual(frame?.width, 400);
        assert.strictEqual(frame?.widthSizing?.min, 400);
        assert.strictEqual(frame?.widthSizing?.max, 640);
        assert.strictEqual(text?.fontSize, 30);
        assert.strictEqual(text?.bold, false);
        assert(text !== undefined);
        assert.strictEqual(typographyOf(text).family, "JetBrains Mono Variable");
        assert.strictEqual(typographyOf(text).weight, 600);
        assert.strictEqual(typographyOf(text).lineHeight, "1.4");
        assert.strictEqual(typographyOf(text).letterSpacing, "2px");
        assert.isTrue(isDesign(file));

        // Deleting an in-use token keeps the visible value and detaches only that binding.
        file = yield* changeThemeToken(file, { kind: "delete", id: opId });
        const rectAfterDelete = activePage(file).layers.find((l) => l.id === rectId);
        assert.strictEqual(rectAfterDelete?.opacity, 0.75);
        assert.strictEqual(rectAfterDelete?.fillOpacity, 0.75);
        assert.isUndefined(rectAfterDelete?.tokenBindings?.opacity);
        assert.isUndefined(rectAfterDelete?.tokenBindings?.fillOpacity);
        assert.strictEqual(rectAfterDelete?.tokenBindings?.radius, radId);
        assert.isTrue(isDesign(file));
      }),
  );

  it.effect(
    "preserves old v2 files without guessing number variable kind and supports explicit kind conversion",
    () =>
      Effect.gen(function* () {
        const { file: base, frameId, rectId, textId } = makeBaseDoc();
        const colorId = ColorTokenId.make("brand");
        const numId = NumberVariableId.make("space-16");
        const typeId = TypographyTokenId.make("heading");

        let legacy = yield* changeColorToken(base, {
          kind: "create",
          id: colorId,
          name: "Brand",
          layerId: rectId,
        });

        legacy = yield* changeNumberVariable(legacy, {
          kind: "create",
          id: numId,
          name: "Space",
          layerId: frameId,
          property: "padding",
        });
        legacy = yield* changeNumberVariable(legacy, {
          kind: "bind",
          id: numId,
          layerId: frameId,
          property: "gap",
        });
        legacy = yield* changeNumberVariable(legacy, {
          kind: "bind",
          id: numId,
          layerId: rectId,
          property: "radius",
        });
        legacy = yield* changeTypographyToken(legacy, {
          kind: "create",
          id: typeId,
          name: "Heading",
          layerId: textId,
        });

        // Old file round-trip: no themeTokens invented, every number variable & binding stays intact.
        const serialized = yield* writeDesign(legacy);
        const reopened = yield* readDesign(serialized);
        assert.isUndefined(reopened.themeTokens);
        assert.deepEqual(reopened.numberVariables, legacy.numberVariables);
        assert.deepEqual(reopened.colorTokens, legacy.colorTokens);
        assert.deepEqual(reopened.typographyTokens, legacy.typographyTokens);
        assert.strictEqual(
          activePage(reopened).layers.find((l) => l.id === frameId)?.numberBindings?.padding,
          numId,
        );
        assert.strictEqual(
          activePage(reopened).layers.find((l) => l.id === rectId)?.numberBindings?.radius,
          numId,
        );

        // Explicitly convert legacy number variable to spacing: padding & gap migrate, radius detaches keeping 24px.
        const converted = yield* convertNumberVariableKind(reopened, numId, "spacing");
        assert.isUndefined(converted.numberVariables);
        assert.strictEqual(converted.themeTokens?.length, 1);
        assert.strictEqual(converted.themeTokens?.[0]?.kind, "spacing");
        assert.strictEqual(converted.themeTokens?.[0]?.name, "Space");
        assert.strictEqual(converted.themeTokens?.[0]?.value, 24);

        const frameAfter = activePage(converted).layers.find((l) => l.id === frameId);
        const rectAfter = activePage(converted).layers.find((l) => l.id === rectId);
        assert.isUndefined(frameAfter?.numberBindings);
        assert.strictEqual(frameAfter?.tokenBindings?.padding, ThemeTokenId.make("space-16"));
        assert.strictEqual(frameAfter?.tokenBindings?.gap, ThemeTokenId.make("space-16"));
        assert.isUndefined(rectAfter?.numberBindings);
        assert.isUndefined(rectAfter?.tokenBindings);
        assert.strictEqual(rectAfter?.radius, 24);
        assert.isTrue(isDesign(converted));

        // Out-of-range conversion (e.g. 150 -> opacity) fails with a typed error.
        const bigNumId = NumberVariableId.make("wide-150");

        const withBig = yield* changeNumberVariable(base, {
          kind: "define",
          id: bigNumId,
          name: "Wide",
          value: 150,
        });

        const opErr = yield* Effect.flip(convertNumberVariableKind(withBig, bigNumId, "opacity"));
        assert.include(opErr.reason, "0% and 100%");

        // ReconcileTokens detaches a locally edited bound property without touching others.
        assert(frameAfter !== undefined && frameAfter.layout !== undefined);
        assert(rectAfter !== undefined);
        const textLayer = activePage(converted).layers[2];
        assert(textLayer !== undefined);

        const editedFrame: Layer = {
          ...frameAfter,
          layout: { ...frameAfter.layout, padding: 40 },
        };

        const patched: DesignFile = {
          ...converted,
          pages: [
            {
              ...activePage(converted),
              layers: [editedFrame, rectAfter, textLayer],
            },
          ],
        };

        const reconciled = reconcileTokens(patched, converted);
        const reconciledFrame = activePage(reconciled).layers.find((l) => l.id === frameId);
        assert.isUndefined(reconciledFrame?.tokenBindings?.padding);
        assert.strictEqual(reconciledFrame?.tokenBindings?.gap, ThemeTokenId.make("space-16"));
        assert.isTrue(isDesign(reconciled));
      }),
  );

  it.effect("rejects invalid values for every typed kind", () =>
    Effect.gen(function* () {
      const { file } = makeBaseDoc();

      const badCases = [
        {
          kind: "define",
          tokenKind: "opacity",
          id: ThemeTokenId.make("bad-op-hi"),
          name: "Bad",
          value: 101,
        },
        {
          kind: "define",
          tokenKind: "opacity",
          id: ThemeTokenId.make("bad-op-lo"),
          name: "Bad",
          value: -1,
        },
        {
          kind: "define",
          tokenKind: "radius",
          id: ThemeTokenId.make("bad-rad"),
          name: "Bad",
          value: -4,
        },
        {
          kind: "define",
          tokenKind: "spacing",
          id: ThemeTokenId.make("bad-sp"),
          name: "Bad",
          value: -1,
        },
        {
          kind: "define",
          tokenKind: "container",
          id: ThemeTokenId.make("bad-ctr"),
          name: "Bad",
          value: 0,
        },
        {
          kind: "define",
          tokenKind: "breakpoint",
          id: ThemeTokenId.make("bad-bp"),
          name: "Bad",
          value: 0,
        },
        {
          kind: "define",
          tokenKind: "fontWeight",
          id: ThemeTokenId.make("bad-fw-0"),
          name: "Bad",
          value: 0,
        },
        {
          kind: "define",
          tokenKind: "fontWeight",
          id: ThemeTokenId.make("bad-fw-hi"),
          name: "Bad",
          value: 1001,
        },
        {
          kind: "define",
          tokenKind: "fontWeight",
          id: ThemeTokenId.make("bad-fw-dec"),
          name: "Bad",
          value: 450.5,
        },
        {
          kind: "define",
          tokenKind: "fontSize",
          id: ThemeTokenId.make("bad-fs"),
          name: "Bad",
          value: 0,
        },
        {
          kind: "define",
          tokenKind: "lineHeight",
          id: ThemeTokenId.make("bad-lh"),
          name: "Bad",
          value: "0",
        },
        {
          kind: "define",
          tokenKind: "letterSpacing",
          id: ThemeTokenId.make("bad-ls"),
          name: "Bad",
          value: "wide",
        },
      ] as const;

      for (const cmd of badCases) {
        const err = yield* Effect.flip(changeThemeToken(file, cmd));
        assert.isString(err.reason);
        assert.isAbove(err.reason.length, 0);
      }
    }),
  );
});
